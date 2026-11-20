"""Read-only print watcher for the X2D.

Listens to the printer's MQTT status reports and logs every change in print
stage/state/errors, plus progress and temperatures every 30s. Sends NOTHING to
the printer (on-connect status request disabled, only reads cached reports).

Usage (from backend/):
    .venv/bin/python -u scripts/print_watch.py > scripts/print_watch.log 2>/dev/null

Stops by itself after DURATION seconds; Ctrl-C to stop early.
"""
import json, sys, time
from datetime import datetime
sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parent.parent))
import bambulabs_api as bl
from bambulabs_api.states_info import PrintStatus
from main import settings

DURATION = 60 * 60
p = bl.Printer(settings.printer_ip, settings.printer_access_code, settings.printer_serial)
m = p.mqtt_client
# READ ONLY: don't send the library's on-connect pushall/get_version/get_history
# request. The script only subscribes and reads cached reports (m.dump()); it
# never calls library getters, which can also send pushall.
m.pushall_aggressive = False
p.mqtt_start()
for _ in range(30):
    if p.mqtt_client_ready(): break
    time.sleep(0.5)
time.sleep(2)
start = time.time()
def log(msg): print(f"[{datetime.now():%H:%M:%S}] {msg}", flush=True)

def stage_name(n):
    try: return PrintStatus(n).name
    except Exception: return "<not in library>"

def events():
    pr = m.dump().get("print", {})
    ext = ((pr.get("device") or {}).get("extruder") or {})
    s = {
        "gcode_state": pr.get("gcode_state"),
        "stg_cur": pr.get("stg_cur"),
        "stg_cur_name": stage_name(pr.get("stg_cur", -1)),
        "stg": pr.get("stg"),
        "mc_print_stage": pr.get("mc_print_stage"), "mc_print_sub_stage": pr.get("mc_print_sub_stage"), "mc_stage": pr.get("mc_stage"),
        "print_error": pr.get("print_error"), "mc_print_error_code": pr.get("mc_print_error_code"),
        "hms": [(h.get("attr"), h.get("code")) for h in pr.get("hms") or []],
        "subtask_name": pr.get("subtask_name"), "total_layers": pr.get("total_layer_num"),
        "ams_tray_now": (pr.get("ams") or {}).get("tray_now"),
        "extruder.state": ext.get("state"),
        "extruder.active(stat,hnow,htar)": [(e.get("id"), e.get("stat"), e.get("hnow"), e.get("htar")) for e in ext.get("info") or []],
    }
    return s

def periodic():
    pr = m.dump().get("print", {})
    ext = ((pr.get("device") or {}).get("extruder") or {}).get("info") or []
    noz = [(e.get("id"), e.get("temp"), (e.get("temp") or 0) & 0xFFFF, (e.get("temp") or 0) >> 16) for e in ext]
    return (f"PERIODIC percent={pr.get('mc_percent')} remaining={pr.get('mc_remaining_time')} layer={pr.get('layer_num')}/{pr.get('total_layer_num')} "
            f"nozzles(id,raw,cur,tar)={noz} top_nozzle={pr.get('nozzle_temper')}/{pr.get('nozzle_target_temper')} "
            f"bed={pr.get('bed_temper')}/{pr.get('bed_target_temper')}")

prev = events()
log("BASELINE " + json.dumps(prev))
log(periodic())
last_periodic = time.time()
while time.time() - start < DURATION:
    time.sleep(1)
    cur = events()
    changes = {k: f"{prev.get(k)} -> {v}" for k, v in cur.items() if prev.get(k) != v}
    if changes:
        log("CHANGE " + json.dumps(changes))
    prev = cur
    if time.time() - last_periodic >= 30 or "stg_cur" in changes or "gcode_state" in changes:
        log(periodic()); last_periodic = time.time()
log("DONE")
p.mqtt_stop()
