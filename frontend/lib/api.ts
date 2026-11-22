import type { components } from "./api-schema";

// Types generated from the backend's OpenAPI spec (`npm run gen:api` to refresh).
type Schemas = components["schemas"];
export type Status = Schemas["Status"];
export type Temperatures = Schemas["Temperatures"];
export type Temperature = Schemas["Temperature"];
export type Light = Schemas["Light"];
export type LightState = Schemas["LightUpdate"]["state"];
export type Fans = Schemas["Fans"];
export type FanName = keyof Fans;
export type Filament = Schemas["Filament"];
export type Spool = Schemas["Spool"];
export type Alert = Schemas["Alert"];
export type AlertSeverity = NonNullable<Alert["severity"]>;
export type Job = Schemas["Job"];
export type PrinterInfo = Schemas["PrinterInfo"];
export type DailyPrint = Schemas["DailyPrint"];
export type CooldownStatus = Schemas["CooldownStatus"];

// WebSocket messages aren't in the OpenAPI spec; this mirrors the backend's Snapshot model.
export type Snapshot =
  | {
      connected: true;
      status: Status;
      job: Job;
      temperatures: Temperatures;
      light: Light;
      fans: Fans;
      filament: Filament;
      alerts: Alert[];
      timelapse: boolean | null;
      cooldown: CooldownStatus | null;
    }
  | { connected: false };

/** Absolute (`http://localhost:8000` in dev) or a same-origin path (`/api` behind the Docker proxy). */
export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8000";

/** Browser only: resolves a relative API_BASE against the page's own address. */
export function eventsUrl() {
  const url = new URL(`${API_BASE}/events`, window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.href;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(API_BASE + path, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new Error(body.detail || `${res.status} ${res.statusText}`);
  return body as T;
}

export const setLight = (state: LightState) =>
  api<Light>("/light", { method: "PUT", body: JSON.stringify({ state }) });

/** `force` bypasses the backend's "no fan changes while printing" guard (see FRONTEND_REQUESTS.md #2). */
export const setFan = (fan: FanName, speedPercent: number, force = false) =>
  api(`/fans/${fan}`, {
    method: "PUT",
    body: JSON.stringify(
      force
        ? { speed_percent: speedPercent, force: true }
        : { speed_percent: speedPercent },
    ),
  });

/** Both chamber fans at 100% for `minutes`, then back to their previous speeds. Adds time if one is running. */
export const startCooldown = (minutes: number) =>
  api<CooldownStatus>("/fans/cooldown", {
    method: "POST",
    body: JSON.stringify({ minutes }),
  });

/** End the cooldown now and set the chamber fans back. */
export const stopCooldown = () => api("/fans/cooldown", { method: "DELETE" });

export type PrintAction = "pause" | "resume" | "stop";

/** Pause, resume or stop the current print. Resolves once the printer has the command; watch the Snapshot for the result. */
export const controlPrint = (action: PrintAction) =>
  api(`/print/${action}`, { method: "POST" });

export type SpeedLevel = NonNullable<Status["speed_level"]>;

/** Set the print speed level. Resolves once the printer has the command; watch status.speed_level for the result. */
export const setPrintSpeed = (level: SpeedLevel) =>
  api("/print/speed", { method: "PUT", body: JSON.stringify({ level }) });

export type NozzleSide = "left" | "right";

/** Preheat: set one nozzle's target °C (0 = off). Refused during a print. */
export const setNozzleTarget = (side: NozzleSide, target: number) =>
  api(`/temperatures/nozzle/${side}`, {
    method: "PUT",
    body: JSON.stringify({ target }),
  });

/** Preheat: set the bed's target °C (0 = off, max 120). Refused during a print. */
export const setBedTarget = (target: number) =>
  api("/temperatures/bed", { method: "PUT", body: JSON.stringify({ target }) });

/** Load filament from an AMS slot; watch the slot's `loaded_in` for the result (can take minutes). */
export const loadFilament = (amsId: number, slot: number) =>
  api("/filament/load", {
    method: "POST",
    body: JSON.stringify({ ams_id: amsId, slot }),
  });

/** Unload the filament fed from this AMS unit. */
export const unloadFilament = (amsId: number) =>
  api("/filament/unload", {
    method: "POST",
    body: JSON.stringify({ ams_id: amsId }),
  });

/** Turn onboard timelapse recording on or off; watch Snapshot.timelapse for the result. */
export const setTimelapse = (enabled: boolean) =>
  api("/camera/timelapse", {
    method: "PUT",
    body: JSON.stringify({ enabled }),
  });
