import asyncio
import time
from contextlib import asynccontextmanager
from datetime import datetime
from typing import Literal
from urllib.parse import urlsplit

import bambulabs_api as bl
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from pydantic_settings import BaseSettings, SettingsConfigDict

from camera import FPS as CAMERA_FPS, Camera, CameraError
from cooldown import CHAMBER_FANS, MAX_MINUTES as COOLDOWN_MAX_MINUTES, Cooldown, CooldownError, CooldownStatus
from daily_print import COVER_FILE, DailyPrint, DailyPrintError, DailyPrintService


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")  # .env also holds TZ for Docker

    printer_ip: str
    printer_access_code: str
    printer_serial: str
    frontend_origins: list[str] = ["http://localhost:5173", "http://localhost:3000"]
    fetchlayer_api_key: str | None = None  # optional; enables /daily-print


settings = Settings()
printer = bl.Printer(settings.printer_ip, settings.printer_access_code, settings.printer_serial)
daily_print = DailyPrintService(settings.fetchlayer_api_key)
camera = Camera(settings.printer_ip, settings.printer_access_code)
cooldown = Cooldown(lambda fan, percent: send_fan_speed(fan, percent))


async def run_cooldown_timer() -> None:
    while True:
        await asyncio.sleep(1)
        r = raw_report()
        if r:  # can't set fans back while disconnected; an overdue cooldown finishes once reconnected
            await run_in_threadpool(cooldown.tick, r.get("gcode_state") in PRINTING_STATES)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Hold one MQTT connection to the printer for the life of the server.
    printer.mqtt_start()
    cooldown_timer = asyncio.create_task(run_cooldown_timer())
    yield
    cooldown_timer.cancel()
    camera.stop()
    printer.mqtt_stop()


app = FastAPI(title="Bambuzl3d API", version="0.10.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.frontend_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)


# --- Models -----------------------------------------------------------------

LightState = Literal["on", "off"]
FanName = Literal["part", "chamber_left", "chamber_right", "exhaust"]
NozzleSide = Literal["left", "right"]

# X2D extruder ids -> physical side (confirmed 2026-11-17: a print on the left
# nozzle reported as id 1).
NOZZLE_SIDES: dict[int, NozzleSide] = {0: "right", 1: "left"}

# X2D fans, mapped by toggling each on the touchscreen and watching the report:
# name -> (M106 P<index> used to set it, device.airduct.parts id that reports it).
# bambulabs-api calls index 2 "aux" and 3 "chamber", and doesn't know index 10.
FANS: dict[str, tuple[int, int]] = {
    "part": (1, 16),
    "chamber_left": (2, 32),
    "chamber_right": (10, 160),
    "exhaust": (3, 48),
}


class Light(BaseModel):
    state: LightState | Literal["unknown"]


class LightUpdate(BaseModel):
    state: LightState


SpeedLevel = Literal["silent", "standard", "sport", "ludicrous"]
# Bambu's speed levels (spd_lvl / print_speed param), per ha-bambulab. bambulabs-api
# numbers them 0-3, which is off by one.
SPEED_LEVELS: dict[int, SpeedLevel] = {1: "silent", 2: "standard", 3: "sport", 4: "ludicrous"}


class Status(BaseModel):
    state: str  # Bambu gcode_state: IDLE, PREPARE, RUNNING, PAUSE, FINISH, FAILED
    job_name: str | None
    progress_percent: int | None
    remaining_minutes: int | None
    layer: int | None
    total_layers: int | None
    error_code: int
    speed_level: SpeedLevel | None  # None if the printer didn't report it
    speed_percent: int | None  # e.g. 100 for standard


class SpeedUpdate(BaseModel):
    level: SpeedLevel


class Temperature(BaseModel):
    current: float | None
    target: float | None


class Nozzle(Temperature):
    id: int
    side: NozzleSide | None


class Temperatures(BaseModel):
    nozzles: list[Nozzle]
    bed: Temperature
    chamber: Temperature


class Fans(BaseModel):
    # Percent, 0-100. None if the printer didn't report that fan.
    part: int | None
    chamber_left: int | None
    chamber_right: int | None
    exhaust: int | None


class FanUpdate(BaseModel):
    speed_percent: int = Field(ge=0, le=100)
    force: bool = False  # True = allow even while printing (e.g. tuning a filament profile)


class FanSet(BaseModel):
    fan: FanName
    speed_percent: int


class Spool(BaseModel):
    slot: int
    loaded_in: NozzleSide | Literal["nozzle"] | None  # which nozzle this filament is loaded into, if any
    empty: bool
    material: str | None  # e.g. "PLA", "PETG"
    color: str | None  # CSS hex with alpha, e.g. "#D3C5A3FF"
    colors: list[str]  # all colors for multi-color filament; [color] otherwise
    remaining_percent: int | None  # None when unknown (common, even for Bambu spools)
    nozzle_temp_min: int | None
    nozzle_temp_max: int | None


class AmsUnit(BaseModel):
    id: int
    humidity_percent: int | None
    temperature: float | None
    slots: list[Spool]


class Filament(BaseModel):
    ams_units: list[AmsUnit]
    external: list[Spool]  # spools on the external holders (no AMS)


PrintAction = Literal["pause", "resume", "stop"]


class PrintCommand(BaseModel):
    action: PrintAction
    sent: bool  # the printer got the command; watch status.state for the result


class CameraStatus(BaseModel):
    streaming: bool  # ffmpeg is connected and reading the camera
    error: str | None  # why the last attempt stopped, if it did


class Job(BaseModel):
    name: str | None
    state: str
    plate: int | None
    design_id: str | None
    makerworld_url: str | None


Severity = Literal["fatal", "serious", "common", "info"]


class Alert(BaseModel):
    name: str  # which part of the printer raised it, e.g. "Mainboard alert"
    code: str  # Bambu HMS code, e.g. "0500_0600_0002_0070"
    severity: Severity | None
    raised_at: str | None  # printer-local time, e.g. "Oct 29, 2026, 7:46 AM"
    wiki_url: str


class Module(BaseModel):
    name: str
    product_name: str | None
    version: str | None


class NozzleInfo(BaseModel):
    id: int
    side: NozzleSide | None
    type: str | None
    diameter_mm: float | None


class Storage(BaseModel):
    free_mb: int
    total_mb: int


class PrinterInfo(BaseModel):
    model: str | None
    firmware: str | None
    firmware_update_available: bool
    modules: list[Module]
    nozzles: list[NozzleInfo]
    wifi_signal_dbm: int | None
    timelapse_storage: Storage | None


class TargetUpdate(BaseModel):
    target: int = Field(ge=0, le=320)  # °C; 0 turns the heater off


class LoadRequest(BaseModel):
    ams_id: int  # AMS unit id (0, 1, ...)
    slot: int  # 0-3


class UnloadRequest(BaseModel):
    ams_id: int  # AMS unit whose filament is loaded


class TimelapseUpdate(BaseModel):
    enabled: bool


class Snapshot(BaseModel):
    """Everything that changes over time, pushed over the /events WebSocket."""
    connected: bool
    status: Status | None = None
    job: Job | None = None
    temperatures: Temperatures | None = None
    light: Light | None = None
    fans: Fans | None = None
    filament: Filament | None = None
    alerts: list[Alert] | None = None
    timelapse: bool | None = None  # onboard timelapse recording; None if not reported
    cooldown: CooldownStatus | None = None  # chamber cooldown in progress, if any


class CooldownRequest(BaseModel):
    minutes: int = Field(ge=1, le=COOLDOWN_MAX_MINUTES)  # starts a cooldown, or adds to the running one


# --- Helpers ----------------------------------------------------------------

PRINTING_STATES = {"PREPARE", "RUNNING", "PAUSE"}


def as_int(value) -> int | None:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def as_float(value) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def raw_report() -> dict:
    """The latest status report the printer pushed over MQTT ({} if none yet)."""
    if not printer.mqtt_client_connected():
        return {}
    return printer.mqtt_client.dump().get("print", {})


def printer_report() -> dict:
    """Like raw_report(), but raises 503 for REST endpoints when there's no data."""
    if not printer.mqtt_client_connected():
        raise HTTPException(status_code=503, detail="Not connected to printer")
    report = raw_report()
    if not report:
        raise HTTPException(status_code=503, detail="No status received from printer yet")
    return report


def publish(payload: dict) -> bool:
    # The library has no public way to publish a raw command, so we use its
    # internal publisher.
    return printer.mqtt_client._PrinterMQTTClient__publish_command(payload)


def require_ok(ok: bool) -> None:
    if not ok:
        raise HTTPException(status_code=502, detail="Printer did not accept the command")


# --- Builders: printer report -> API model ------------------------------------

def build_status(r: dict) -> Status:
    return Status(
        state=r.get("gcode_state", "UNKNOWN"),
        job_name=r.get("subtask_name") or None,
        progress_percent=as_int(r.get("mc_percent")),
        remaining_minutes=as_int(r.get("mc_remaining_time")),
        layer=as_int(r.get("layer_num")),
        total_layers=as_int(r.get("total_layer_num")),
        error_code=as_int(r.get("mc_print_error_code")) or 0,
        speed_level=SPEED_LEVELS.get(as_int(r.get("spd_lvl"))),
        speed_percent=as_int(r.get("spd_mag")),
    )


def build_temperatures(r: dict) -> Temperatures:
    device = r.get("device") or {}

    # Multi-nozzle printers (H2D, X2D) report each extruder under device.extruder.
    # Each "temp" packs current in the low 16 bits and target in the high 16 bits
    # (confirmed during a print: 14417947 = 27°C heading to 220°C). Single-nozzle
    # printers only have the top-level fields.
    extruders = (device.get("extruder") or {}).get("info") or []
    if extruders:
        nozzles = []
        for i, e in enumerate(extruders):
            nozzle_id = e.get("id", i)
            nozzles.append(Nozzle(id=nozzle_id, side=NOZZLE_SIDES.get(nozzle_id),
                                  current=e.get("temp", 0) & 0xFFFF, target=e.get("temp", 0) >> 16))
    else:
        nozzles = [Nozzle(id=0, side=None, current=as_float(r.get("nozzle_temper")),
                          target=as_float(r.get("nozzle_target_temper")))]

    chamber = as_float(r.get("chamber_temper"))
    if chamber is None:
        chamber = as_float(((device.get("ctc") or {}).get("info") or {}).get("temp"))

    return Temperatures(
        nozzles=nozzles,
        bed=Temperature(current=as_float(r.get("bed_temper")), target=as_float(r.get("bed_target_temper"))),
        chamber=Temperature(current=chamber, target=None),
    )


def build_light(r: dict) -> Light:
    # The library's get_light_state() reads the first entry of lights_report,
    # which isn't guaranteed to be the chamber light.
    lights = r.get("lights_report") or []
    mode = next((l.get("mode") for l in lights if l.get("node") == "chamber_light"), None)
    return Light(state=mode if mode in ("on", "off") else "unknown")


def build_fans(r: dict) -> Fans:
    # airduct parts report every fan's actual speed as a 0-100 percent. (The
    # older fan_gear field only covers three fans and misses chamber_right.)
    parts = ((r.get("device") or {}).get("airduct") or {}).get("parts") or []
    speeds = {p.get("id"): as_int(p.get("state")) for p in parts}
    return Fans(**{name: speeds.get(part_id) for name, (_, part_id) in FANS.items()})


def loaded_trays(r: dict) -> dict[tuple[int, int], NozzleSide | Literal["nozzle"]]:
    """(ams_id, slot) -> nozzle it's loaded into. External spools use (254|255, 0).

    Dual-nozzle printers report each extruder's loaded tray in device.extruder.info[].snow
    as (ams << 8) | slot (per ha-bambulab); 0xFFFF means none. Others use ams.tray_now
    (ams*4 + slot, 254 = external, 255 = none). Not yet observed on the X2D.
    """
    loaded: dict[tuple[int, int], NozzleSide | Literal["nozzle"]] = {}
    for e in ((r.get("device") or {}).get("extruder") or {}).get("info") or []:
        snow = as_int(e.get("snow"))
        side = NOZZLE_SIDES.get(as_int(e.get("id")))
        if snow is None or snow == 0xFFFF or side is None:
            continue
        ams, slot = snow >> 8, snow & 0xFF
        loaded[(ams, 0) if ams in (254, 255) else (ams, slot)] = side
    if not loaded:
        now = as_int((r.get("ams") or {}).get("tray_now"))
        if now is not None and now < 254:
            loaded[(now // 4, now % 4)] = "nozzle"
        elif now == 254:
            loaded[(254, 0)] = "nozzle"
    return loaded


def build_spool(t: dict, slot: int, external: bool, loaded_in=None) -> Spool:
    material = t.get("tray_type") or None
    colors = [f"#{c}" for c in (t.get("cols") or []) if c]
    color = f"#{t['tray_color']}" if t.get("tray_color") else (colors[0] if colors else None)
    remain = as_int(t.get("remain"))
    return Spool(
        slot=slot,
        loaded_in=loaded_in,
        empty=material is None,
        material=material,
        color=color,
        colors=colors or ([color] if color else []),
        # -1 means unknown; external holders have no sensor at all.
        remaining_percent=None if external or remain is None or remain < 0 else remain,
        nozzle_temp_min=as_int(t.get("nozzle_temp_min")),
        nozzle_temp_max=as_int(t.get("nozzle_temp_max")),
    )


def build_filament(r: dict) -> Filament:
    loaded = loaded_trays(r)
    units = []
    for u in (r.get("ams") or {}).get("ams") or []:
        units.append(AmsUnit(
            id=as_int(u.get("id")) or 0,
            humidity_percent=as_int(u.get("humidity_raw")),
            temperature=as_float(u.get("temp")),
            slots=[build_spool(t, as_int(t.get("id")) or i, external=False,
                               loaded_in=loaded.get((as_int(u.get("id")) or 0, as_int(t.get("id")) or i)))
                   for i, t in enumerate(u.get("tray") or [])],
        ))
    external = [build_spool(t, as_int(t.get("id")) or 0, external=True,
                            loaded_in=loaded.get((as_int(t.get("id")) or 0, 0)))
                for t in r.get("vir_slot") or []]
    return Filament(ams_units=units, external=external)


# Module/severity decoding per ha-bambulab (pybambu utils.py/const.py). Not
# documented by Bambu, so best-effort; the X2D may use module ids not listed.
HMS_MODULES = {0x03: "Motion controller", 0x05: "Mainboard", 0x07: "AMS", 0x08: "Toolhead", 0x0C: "Camera"}
HMS_SEVERITIES: dict[int, Severity] = {1: "fatal", 2: "serious", 3: "common", 4: "info"}
HMS_WIKI_URL = "https://wiki.bambulab.com/en/hms/home"


def readable_time(ts: str) -> str | None:
    try:
        t = datetime.strptime(ts, "%Y%m%d%H%M%S")
    except ValueError:
        return None
    return f"{t:%b} {t.day}, {t.year}, {t.hour % 12 or 12}:{t:%M} {t:%p}"


def build_alerts(r: dict) -> list[Alert]:
    # The printer only lists alerts that are currently active.
    alerts = []
    for h in r.get("hms") or []:
        attr, code = as_int(h.get("attr")) or 0, as_int(h.get("code")) or 0
        alerts.append(Alert(
            name=f"{HMS_MODULES.get((attr >> 24) & 0xFF, 'Printer')} alert",
            code=f"{attr >> 16:04X}_{attr & 0xFFFF:04X}_{code >> 16:04X}_{code & 0xFFFF:04X}",
            severity=HMS_SEVERITIES.get(code >> 16),
            raised_at=readable_time(str(h.get("ts_unix"))),
            wiki_url=HMS_WIKI_URL,
        ))
    return alerts


def build_job(r: dict) -> Job:
    # The printer doesn't clear design_id for prints sent from a computer
    # (project_id "0"), so it would still point at the last MakerWorld print.
    # Only trust it when the current job came from MakerWorld/cloud.
    from_cloud = str(r.get("project_id") or "0") != "0"
    design_id = str(r.get("design_id") or "")
    design_id = design_id if from_cloud and design_id not in ("", "0") else None
    return Job(
        name=r.get("subtask_name") or None,
        state=r.get("gcode_state", "UNKNOWN"),
        plate=as_int(r.get("plate_idx")),
        design_id=design_id,
        makerworld_url=f"https://makerworld.com/en/models/{design_id}" if design_id else None,
    )


def build_timelapse(r: dict) -> bool | None:
    value = (r.get("ipcam") or {}).get("timelapse")
    return {"enable": True, "disable": False}.get(value)


def build_snapshot() -> Snapshot:
    r = raw_report()
    if not r:
        return Snapshot(connected=False)
    return Snapshot(
        connected=True,
        status=build_status(r),
        job=build_job(r),
        temperatures=build_temperatures(r),
        light=build_light(r),
        fans=build_fans(r),
        filament=build_filament(r),
        alerts=build_alerts(r),
        timelapse=build_timelapse(r),
        cooldown=cooldown.status(),
    )


# --- REST endpoints -----------------------------------------------------------

@app.get("/status", response_model=Status)
def get_status() -> Status:
    """What the printer is doing and how far along the current (or last) job is."""
    return build_status(printer_report())


@app.get("/temperatures", response_model=Temperatures)
def get_temperatures() -> Temperatures:
    """Current and target temperatures in °C. Chamber has no target."""
    return build_temperatures(printer_report())


@app.get("/light", response_model=Light)
def get_light() -> Light:
    """Current state of the printer's chamber light."""
    return build_light(printer_report())


@app.put("/light", response_model=Light)
def set_light(update: LightUpdate) -> Light:
    """Turn the chamber light on or off."""
    printer_report()
    # bambulabs-api's turn_light_on/off send a bare {"led_mode": ...} payload that
    # the printer ignores; the full "ledctrl" command naming the node works.
    require_ok(publish({
        "system": {
            "sequence_id": "0",
            "command": "ledctrl",
            "led_node": "chamber_light",
            "led_mode": update.state,
            "led_on_time": 500,
            "led_off_time": 500,
            "loop_times": 0,
            "interval_time": 0,
        }
    }))
    return Light(state=update.state)


@app.get("/fans", response_model=Fans)
def get_fans() -> Fans:
    """Current fan speeds in percent."""
    return build_fans(printer_report())


@app.put("/fans/{fan}", response_model=FanSet)
def set_fan(fan: FanName, update: FanUpdate) -> FanSet:
    """Set a fan's speed. While printing, requires `force: true`.

    Fans ramp over a few seconds, so GET /fans lags behind the requested speed.
    Mid-print, the slicer's own fan commands may override a manual change.
    """
    r = printer_report()
    if r.get("gcode_state") in PRINTING_STATES and not update.force:
        raise HTTPException(status_code=409, detail="Printer is printing; send force=true to change fans anyway")
    if fan in CHAMBER_FANS:
        cooldown.cancel(f"{fan} set by hand")
    require_ok(send_fan_speed(fan, update.speed_percent))
    return FanSet(fan=fan, speed_percent=update.speed_percent)


def send_fan_speed(fan: str, percent: int) -> bool:
    # Sends M106 P<index> S<0-255>; each index verified against the airduct report.
    fan_index, _ = FANS[fan]
    return printer.mqtt_client._set_fan_speed(round(percent * 255 / 100), fan_index)


@app.post("/fans/cooldown", response_model=CooldownStatus)
def start_cooldown(req: CooldownRequest) -> CooldownStatus:
    """Run both chamber fans at 100% for `minutes`, then set them back to their previous speeds.

    If a cooldown is already running, adds `minutes` to it (capped at 60 minutes
    remaining). 409 during a print. Watch `cooldown` in the Snapshot for the countdown.
    A print starting, or setting a chamber fan by hand, cancels it (fans left as they are).
    """
    r = printer_report()
    require_not_printing(r, "start a cooldown")
    try:
        return cooldown.start_or_extend(req.minutes, build_fans(r).model_dump())
    except CooldownError as e:
        raise HTTPException(status_code=502, detail=str(e))


@app.delete("/fans/cooldown", status_code=204)
def stop_cooldown() -> None:
    """End the cooldown now and set the chamber fans back. 502 if the printer didn't accept it (it keeps retrying)."""
    printer_report()
    try:
        cooldown.stop()
    except CooldownError as e:
        raise HTTPException(status_code=502, detail=str(e))


# Which states each print command is allowed from. Pause only while actually
# printing; stop also during the startup routine (PREPARE).
PRINT_ACTION_STATES: dict[str, set[str]] = {
    "pause": {"RUNNING"},
    "resume": {"PAUSE"},
    "stop": {"PREPARE", "RUNNING", "PAUSE"},
}


@app.post("/print/{action}", response_model=PrintCommand)
def control_print(action: PrintAction) -> PrintCommand:
    """Pause, resume or stop the current print. Stop cancels it for good.

    409 if the printer isn't in a state where the action applies (e.g. resume
    while running). A 200 means the printer received the command; the result
    shows up as `status.state` changing (PAUSE / RUNNING / FAILED or IDLE).
    """
    r = printer_report()
    state = r.get("gcode_state", "UNKNOWN")
    if state not in PRINT_ACTION_STATES[action]:
        raise HTTPException(status_code=409, detail=f"Can't {action} while the printer is {state}")
    # bambulabs-api's pause_print/resume_print/stop_print omit sequence_id, which
    # the X2D ignores (as with get_version), so send the command ourselves.
    require_ok(publish({"print": {"sequence_id": "0", "command": action, "param": ""}}))
    return PrintCommand(action=action, sent=True)


@app.put("/print/speed", response_model=SpeedUpdate)
def set_print_speed(update: SpeedUpdate) -> SpeedUpdate:
    """Set the print speed level (silent / standard / sport / ludicrous) during a print.

    409 when not printing. A 200 means the printer received the command; the
    result shows up as `status.speed_level` changing.
    """
    r = printer_report()
    state = r.get("gcode_state", "UNKNOWN")
    if state not in PRINTING_STATES:
        raise HTTPException(status_code=409, detail=f"Speed can only be changed during a print (printer is {state})")
    level = next(n for n, name in SPEED_LEVELS.items() if name == update.level)
    # Sent directly (not bambulabs-api's set_print_speed) for sequence_id and the 1-4 numbering.
    require_ok(publish({"print": {"sequence_id": "0", "command": "print_speed", "param": str(level)}}))
    return update


def require_not_printing(r: dict, what: str) -> None:
    state = r.get("gcode_state", "UNKNOWN")
    if state in PRINTING_STATES:
        raise HTTPException(status_code=409, detail=f"Can't {what} during a print (printer is {state})")


@app.put("/temperatures/nozzle/{side}", response_model=TargetUpdate)
def set_nozzle_target(side: NozzleSide, update: TargetUpdate) -> TargetUpdate:
    """Set one nozzle's target temperature (preheat). 0 turns it off. 409 during a print."""
    r = printer_report()
    require_not_printing(r, "change nozzle temperature")
    extruders = ((r.get("device") or {}).get("extruder") or {}).get("info") or []
    index = next((i for i, s in NOZZLE_SIDES.items() if s == side), None)
    if extruders:
        if index not in {as_int(e.get("id")) for e in extruders}:
            raise HTTPException(status_code=404, detail=f"This printer has no {side} nozzle")
        # Per-nozzle command used by Bambu Studio / OrcaSlicer for dual-nozzle printers
        # (extruder_index 0 = main/right, 1 = left on the X2D).
        payload = {"print": {"sequence_id": "0", "command": "set_nozzle_temp",
                             "extruder_index": index, "target_temp": update.target}}
    else:
        payload = {"print": {"sequence_id": "0", "command": "gcode_line", "param": f"M104 S{update.target}\n"}}
    require_ok(publish(payload))
    return update


@app.put("/temperatures/bed", response_model=TargetUpdate)
def set_bed_target(update: TargetUpdate) -> TargetUpdate:
    """Set the bed target temperature (preheat). 0 turns it off. 409 during a print."""
    if update.target > 120:
        raise HTTPException(status_code=422, detail="Bed target can't be above 120 °C")
    r = printer_report()
    require_not_printing(r, "change bed temperature")
    require_ok(publish({"print": {"sequence_id": "0", "command": "gcode_line", "param": f"M140 S{update.target}\n"}}))
    return update


@app.post("/filament/load", response_model=LoadRequest)
def load_filament(req: LoadRequest) -> LoadRequest:
    """Load filament from an AMS slot. The printer heats, cuts/retracts what's loaded, and feeds the new one.

    409 during a print or if the slot is empty; 404 if there's no such slot. The
    result shows up as that slot's `loaded_in` changing (can take a few minutes).
    """
    r = printer_report()
    require_not_printing(r, "load filament")
    unit = next((u for u in (r.get("ams") or {}).get("ams") or [] if as_int(u.get("id")) == req.ams_id), None)
    tray = next((t for t in (unit or {}).get("tray") or [] if as_int(t.get("id")) == req.slot), None)
    if tray is None:
        raise HTTPException(status_code=404, detail=f"No AMS slot {req.ams_id}/{req.slot}")
    if not tray.get("tray_type"):
        raise HTTPException(status_code=409, detail="That slot is empty")
    lo, hi = as_int(tray.get("nozzle_temp_min")), as_int(tray.get("nozzle_temp_max"))
    temp = (lo + hi) // 2 if lo and hi else 220
    # ams_change_filament as sent by ha-bambulab and OrcaSlicer: target = ams*4 + slot.
    require_ok(publish({"print": {"sequence_id": "0", "command": "ams_change_filament", "ams_id": req.ams_id,
                                  "slot_id": req.slot, "target": req.ams_id * 4 + req.slot,
                                  "curr_temp": 0, "tar_temp": temp}}))
    return req


@app.post("/filament/unload", response_model=UnloadRequest)
def unload_filament(req: UnloadRequest) -> UnloadRequest:
    """Unload the filament fed from this AMS unit. 409 during a print."""
    r = printer_report()
    require_not_printing(r, "unload filament")
    # slot_id/target 255 = unload (OrcaSlicer: "the new protocol to mark unload").
    require_ok(publish({"print": {"sequence_id": "0", "command": "ams_change_filament", "ams_id": req.ams_id,
                                  "slot_id": 255, "target": 255, "curr_temp": 0, "tar_temp": 0}}))
    return req


@app.put("/camera/timelapse", response_model=TimelapseUpdate)
def set_timelapse(update: TimelapseUpdate) -> TimelapseUpdate:
    """Turn onboard timelapse recording on or off (applies to prints). Watch `timelapse` in the Snapshot."""
    printer_report()
    # Same command Bambu Studio / OrcaSlicer send (command_ipcam_timelapse).
    require_ok(publish({"camera": {"sequence_id": "0", "command": "ipcam_timelapse",
                                   "control": "enable" if update.enabled else "disable"}}))
    return update


@app.get("/filament", response_model=Filament)
def get_filament() -> Filament:
    """Spools loaded in each AMS slot and on the external holders."""
    return build_filament(printer_report())


@app.get("/job", response_model=Job)
def get_job() -> Job:
    """The current job, or the last one if the printer is idle."""
    return build_job(printer_report())


@app.get("/alerts", response_model=list[Alert])
def get_alerts() -> list[Alert]:
    """Active printer health (HMS) notices. Empty when all is well."""
    return build_alerts(printer_report())


@app.get("/printer", response_model=PrinterInfo)
def get_printer() -> PrinterInfo:
    """Model, firmware, hardware modules, nozzles, and network/storage info."""
    r = printer_report()
    data = printer.mqtt_client.dump()

    # Firmware/module versions aren't in the regular push; the printer only sends
    # them in reply to a get_version request, so ask once and wait briefly.
    if not data.get("info", {}).get("module"):
        # bambulabs-api's info_get_version() omits sequence_id and the X2D ignores it.
        publish({"info": {"sequence_id": "0", "command": "get_version"}})
        for _ in range(30):
            if data.get("info", {}).get("module"):
                break
            time.sleep(0.1)
    modules = data.get("info", {}).get("module") or []
    ota = next((m for m in modules if m.get("name") == "ota"), {})

    device = r.get("device") or {}
    ipcam = r.get("ipcam") or {}
    total_kb = as_int(ipcam.get("tl_internal_total_kb"))
    free_kb = as_int(ipcam.get("tl_internal_free_kb"))
    upgrade = r.get("upgrade_state") or {}

    return PrinterInfo(
        model=ota.get("product_name") or None,
        firmware=ota.get("sw_ver"),
        firmware_update_available=bool(upgrade.get("ota_new_version_number")),
        modules=[Module(name=m.get("name", ""), product_name=m.get("product_name") or None,
                        version=m.get("sw_ver")) for m in modules],
        nozzles=[NozzleInfo(id=n.get("id", i), side=NOZZLE_SIDES.get(n.get("id", i)), type=n.get("type") or None, diameter_mm=as_float(n.get("diameter")))
                 for i, n in enumerate((device.get("nozzle") or {}).get("info") or [])],
        wifi_signal_dbm=as_int(str(r.get("wifi_signal", "")).removesuffix("dBm")),
        timelapse_storage=Storage(free_mb=free_kb // 1024, total_mb=total_kb // 1024)
        if total_kb and free_kb is not None else None,
    )


# --- Camera -------------------------------------------------------------------

MJPEG_BOUNDARY = "frame"


@app.get("/camera/status", response_model=CameraStatus)
def get_camera_status() -> CameraStatus:
    """Whether the camera stream is running, and why it last stopped. Doesn't start the camera."""
    streaming, error = camera.status()
    return CameraStatus(streaming=streaming, error=error)


@app.get("/camera/snapshot", responses={200: {"content": {"image/jpeg": {}}}}, response_class=Response)
def get_camera_snapshot() -> Response:
    """The latest camera frame as a JPEG. The first call can take a few seconds.

    503 if the camera can't be reached (ffmpeg missing, LAN Only Liveview off,
    or the printer's camera connection limit reached).
    """
    try:
        frame = camera.snapshot()
    except CameraError as e:
        raise HTTPException(status_code=503, detail=str(e))
    return Response(frame, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@app.get("/camera/stream", responses={200: {"content": {f"multipart/x-mixed-replace; boundary={MJPEG_BOUNDARY}": {}}}},
         response_class=StreamingResponse)
async def get_camera_stream() -> StreamingResponse:
    """Live MJPEG. Use directly as `<img src>`. 503 if the camera can't be reached."""
    try:
        first = await run_in_threadpool(camera.snapshot)
    except CameraError as e:
        raise HTTPException(status_code=503, detail=str(e))

    # Each part ends with the next boundary: browsers only show a part once they see
    # the boundary after it, so ending with it shows every frame as soon as it arrives.
    def part(frame: bytes) -> bytes:
        return (f"Content-Type: image/jpeg\r\nContent-Length: {len(frame)}\r\n\r\n".encode()
                + frame + f"\r\n--{MJPEG_BOUNDARY}\r\n".encode())

    async def frames():
        camera.add_viewer()
        try:
            yield f"--{MJPEG_BOUNDARY}\r\n".encode() + part(first)
            seq, _, _ = camera.latest()
            while True:
                await asyncio.sleep(1 / (CAMERA_FPS * 2))
                new_seq, frame, running = camera.latest()
                if not running:
                    return  # the <img> fires onerror/stops; the dashboard offers a retry
                if new_seq != seq and frame:
                    seq = new_seq
                    yield part(frame)
        finally:
            camera.remove_viewer()

    return StreamingResponse(frames(), media_type=f"multipart/x-mixed-replace; boundary={MJPEG_BOUNDARY}",
                             headers={"Cache-Control": "no-store"})


# --- Print of the day -----------------------------------------------------------

@app.get("/daily-print", response_model=DailyPrint)
def get_daily_print() -> DailyPrint:
    """A random trending MakerWorld model, picked once per day (via FetchLayer).

    Doesn't touch the printer. 503 if no pick is available (no API key, or
    FetchLayer failed and there's no earlier pick to fall back on).
    """
    try:
        return daily_print.current()
    except DailyPrintError as e:
        raise HTTPException(status_code=503, detail=str(e))


@app.post("/daily-print/refresh", response_model=DailyPrint)
def refresh_daily_print() -> DailyPrint:
    """Swap today's pick for a new random model now. Costs ~2 FetchLayer credits.

    Avoids recently shown models. On failure (503), the current pick stays.
    """
    try:
        return daily_print.refresh()
    except DailyPrintError as e:
        raise HTTPException(status_code=503, detail=str(e))


@app.get("/daily-print/cover")
def get_daily_print_cover() -> FileResponse:
    """Cover image for the current daily print (cached on disk)."""
    if not COVER_FILE.exists():
        raise HTTPException(status_code=404, detail="No cover image")
    head = COVER_FILE.read_bytes()[:12]
    media_type = ("image/png" if head.startswith(b"\x89PNG") else
                  "image/webp" if head[8:12] == b"WEBP" else "image/jpeg")
    return FileResponse(COVER_FILE, media_type=media_type, headers={"Cache-Control": "no-cache"})


# --- Live updates -------------------------------------------------------------

@app.websocket("/events")
async def events(ws: WebSocket) -> None:
    """Pushes a full Snapshot on connect and again whenever anything changes."""
    # CORS doesn't apply to WebSockets, so check the origin ourselves. Browsers
    # always send Origin; non-browser clients (scripts, CLI tools) may omit it.
    # Same-origin pages (served through the Docker proxy) are always allowed.
    origin = ws.headers.get("origin")
    same_origin = origin is not None and urlsplit(origin).netloc == ws.headers.get("host")
    if origin is not None and not same_origin and origin not in settings.frontend_origins:
        await ws.close(code=1008)  # policy violation
        return
    await ws.accept()
    last = None
    try:
        while True:
            snapshot = build_snapshot().model_dump_json()
            if snapshot != last:
                await ws.send_text(snapshot)
                last = snapshot
            await asyncio.sleep(1)
    except WebSocketDisconnect:
        pass
