# Bambuzl3d API — Frontend Handoff

**API version 0.10.0** (see `info.version` in `/openapi.json`)

A small FastAPI backend that holds one live connection to a **Bambu Lab X2D** (two nozzles, one AMS 2 Pro, two external spool holders) and exposes it over HTTP + WebSocket.

## Running it

```
cd backend
source .venv/bin/activate
uvicorn main:app --reload        # http://localhost:8000
```

- Interactive docs: `http://localhost:8000/docs`
- **OpenAPI spec: `http://localhost:8000/openapi.json`** is the source of truth for every request/response shape. Generate types from it (`npm run gen:api`) rather than hand-writing them. This doc only covers intent and gotchas.
- CORS allows `http://localhost:5173` and `http://localhost:3000`. Other origins: set `FRONTEND_ORIGINS=["http://..."]` in `backend/.env`. The same list gates the WebSocket: `/events` rejects any other browser origin with HTTP 403, so if the WS handshake fails, check your dev server's port first.

## Changes in 0.10.0 (regenerate types)

- **Chamber cooldown:** both chamber fans at 100% for a set time, then back to the speeds they had before. For after a print (e.g. PETG).
  - `POST /fans/cooldown` `{"minutes": 1–60}` starts one, or adds time to the running one (capped at 60 minutes remaining). **409 during a print.**
  - `DELETE /fans/cooldown` ends it now and sets the fans back (204).
  - `Snapshot.cooldown` is `{remaining_seconds, total_seconds}` or `null`. While one runs, the Snapshot changes (and is sent) every second.
  - The timer runs in the backend and is saved to `backend/data/`, so closing the page or restarting the backend doesn't strand the fans at 100%. If setting them back fails, it retries every second until it works.
  - **Cancelled without touching the fans** when a print starts, or when either chamber fan is set via `PUT /fans/*`.

## Changes in 0.9.0 (regenerate types)

All new commands are refused with **409 during a print** (`PREPARE`/`RUNNING`/`PAUSE`), except timelapse. A 200 means the printer received the command, not that it acted. Confirm from the Snapshot. **None are tested on the real X2D yet.**

- **Preheat:**
  - `PUT /temperatures/nozzle/{left|right}` and `PUT /temperatures/bed`, body `{"target": 0–320}` (bed max 120). 0 turns the heater off.
  - The nozzle command is OrcaSlicer's per-nozzle `set_nozzle_temp`. Confirm via `temperatures.*.target`.
- **Filament:**
  - `POST /filament/load` `{"ams_id", "slot"}` loads from an AMS slot. 404 for no such slot, 409 if it's empty.
  - `POST /filament/unload` `{"ams_id"}` unloads what that AMS fed.
  - New `Spool.loaded_in`: `"left"`/`"right"` (dual-nozzle) or `"nozzle"` (single), else `null`. It's read from `device.extruder.info[].snow`, and that field's format comes from ha-bambulab and hasn't been seen on the X2D yet.
  - A load can take a few minutes (heat, cut, purge).
  - External spools need hands-on steps at the printer, so they have no load endpoint.
- **Timelapse:** `Snapshot.timelapse` is `true`/`false`, or `null` if not reported (from `ipcam.timelapse`). `PUT /camera/timelapse` `{"enabled": bool}` uses the same command Bambu Studio sends.

## Changes in 0.8.0 (regenerate types)

- **Print speed:** `status.speed_level` (`silent`/`standard`/`sport`/`ludicrous`, or `null` if not reported) and `status.speed_percent` (e.g. 100).
  - `PUT /print/speed` with body `{"level": "sport"}` sets it. It returns 409 unless the printer is in `PREPARE`/`RUNNING`/`PAUSE`.
  - A 200 only means the printer received the command. Wait for `status.speed_level` to change in the Snapshot.
  - The level numbers (1–4) come from ha-bambulab. Not yet observed on the X2D.

## Changes in 0.7.0

- **Print control:** `POST /print/pause`, `/print/resume`, `/print/stop`. Stop cancels the print for good, so confirm first in the UI.
  - **409** if the action doesn't fit the current state. Pause only from `RUNNING`, resume only from `PAUSE`, stop from `PREPARE`/`RUNNING`/`PAUSE`.
  - **200** means the printer received the command, not that it acted. Wait for `status.state` in the Snapshot: `PAUSE` after pause, `RUNNING` after resume, and no longer `PREPARE`/`RUNNING`/`PAUSE` after stop (expected `FAILED` or `IDLE`; not yet observed on the X2D).
  - Not yet tested on the real printer. The commands include `sequence_id`, which the library's own versions leave out.

## Changes in 0.6.0

- **Camera:** `GET /camera/stream` (MJPEG, use directly as `<img src>`) and `GET /camera/snapshot` (one JPEG). Both are read-only and never send commands to the printer.
  - The backend runs one `ffmpeg` that reads the printer's RTSPS stream (certificate check off: it's self-signed) (`rtsps://bblp:<access code>@<ip>:322/streaming/live/1`). It re-encodes to 10 fps and at most 1280 px wide, and shares the frames with every viewer. Requires `brew install ffmpeg`.
  - **The printer must have "LAN Only Liveview" turned on** (touchscreen: Settings → Network or General). Firmware updates can turn it back off.
  - ffmpeg starts on the first request (the first frame takes a few seconds) and stops 30 s after the last viewer leaves. The printer only allows a few camera connections (Bambu Studio and Handy count), so the dashboard has a Pause button.
  - **503** means the camera can't be reached. `detail` says why (Liveview off, refused, timeout, ffmpeg missing). An `<img>` can't read the error body, so on `onerror` fetch `/camera/snapshot` to get `detail`.

## Changes in 0.5.0

- **Print of the day:** `GET /daily-print` returns one random trending MakerWorld model, picked once per day. `GET /daily-print/cover` serves its cover image. It never talks to the printer.
  - Data comes from [FetchLayer](https://fetchlayer.dev/makerworld-api), a paid, unofficial third-party MakerWorld API. It needs `FETCHLAYER_API_KEY` in `backend/.env`. One pick costs about 2 credits (one search plus the cover).
  - The pick is cached in `backend/data/` and survives restarts. If FetchLayer fails, you get the previous pick. With no pick at all, you get a **503** whose `detail` says why (e.g. missing key). After a failure, the backend waits an hour before retrying.
  - `has_cover: false` means there's no image, so show a placeholder.
  - `POST /daily-print/refresh` swaps today's pick for a new one right away (about 2 credits). On failure it returns 503 and the current pick stays. The cover URL doesn't change, so add the `model_id` to it to bust the browser cache.

## Changes in 0.4.0 (breaking: regenerate types)

- **Fans renamed:** `part`, `chamber_left`, `chamber_right`, `exhaust`. The old `aux` and `chamber` were really the left chamber fan and the exhaust. The right chamber fan is new.
- **`job` is now in the Snapshot.** Stop fetching `/job` once and caching it: a new print changes it.
- **`job.makerworld_url`** is now `null` for prints sent from a computer (it used to show the previous MakerWorld print's link).
- **Nozzles have `side`** (`"left"` / `"right"`).
- **`PUT /fans/*` accepts `force: true`** to change fans mid-print.
- **Alerts** are now `{ name, code, severity, raised_at, wiki_url }` (see below).

## Recommended data flow

1. Open the WebSocket `ws://localhost:8000/events` and render from it. It sends a full **Snapshot** immediately on connect, then a new full Snapshot whenever anything changes (checked ~1/sec; silent when nothing changes). Snapshots are complete, not diffs — just replace your state.
2. Fetch the rarely-changing stuff once via REST: `GET /printer`.
3. Use REST `PUT`s for actions. Don't optimistically trust the response — the next Snapshot is the truth.
4. Reconnect the WebSocket with backoff if it drops. The backend runs with `--reload`, so it restarts whenever its code changes; expect brief disconnects and 503s while it reconnects to the printer.

Snapshot shape: `{ connected, status, job, temperatures, light, fans, filament, alerts }`. When `connected` is `false`, every other field is `null` — show an offline state.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/status` | Print state, job name, progress %, minutes remaining, layer x/y, error code |
| `GET` | `/job` | Current/last job name, state, plate, MakerWorld design link |
| `GET` | `/temperatures` | Nozzles (array, with `side`), bed, chamber — current + target °C |
| `GET` / `PUT` | `/light` | Chamber light. `PUT` body `{"state": "on" \| "off"}` |
| `GET` | `/fans` | `part`, `chamber_left`, `chamber_right`, `exhaust` speeds, 0–100 % (`null` if not reported) |
| `PUT` | `/fans/{part\|chamber_left\|chamber_right\|exhaust}` | Body `{"speed_percent": 0–100, "force"?: bool}` |
| `GET` | `/filament` | AMS units (humidity, temp, 4 slots each) + external spools |
| `GET` | `/alerts` | Active printer health (HMS) notices |
| `GET` | `/printer` | Model, firmware, hardware modules, nozzles, Wi-Fi dBm, timelapse storage |
| `WS` | `/events` | Live Snapshots (see above) |

Everything in the Snapshot also has a REST `GET`, so polling works as a fallback.

## Errors

- **503** — backend isn't connected to the printer, or hasn't received its first report yet (first ~1–2s after a restart). Show "printer offline", retry.
- **502** — printer rejected a command.
- **409** — `PUT /fans/*` while printing (`PREPARE`/`RUNNING`/`PAUSE`) without `"force": true`.
- **422** — invalid body/path (bad fan name, speed out of range).

## Gotchas worth designing around

**Print status**
- **`status.state`** is Bambu's raw string: `IDLE`, `PREPARE`, `RUNNING`, `PAUSE`, `FINISH`, `FAILED`. `FINISH`/`FAILED` persist after a job until the next one starts, so the "last job" info stays visible when idle.
- **`progress_percent` includes the startup routine.** It jumped to 7% at layer 1 on a test print, so don't treat it as "fraction of layers done".
- **`remaining_minutes`** is confirmed to be minutes (matches the printer's screen).
- **`status.job_name`** duplicates `job.name`; prefer `job`.

**Job**
- **`job.makerworld_url`** is set only for prints started from MakerWorld/cloud, otherwise `null`. The link format (`makerworld.com/en/models/<design_id>`) is still unverified.

**Temperatures**
- **Nozzles:** use `side` for labels (id 1 = left, id 0 = right; confirmed during a real print). `target` 0 means not heating. During a print, the active nozzle's target moves around in startup (e.g. 240 °C for loading, 140 °C for wiping, then the print temp).
- **Chamber** has a current temperature but `target` is always `null`.

**Light and fans**
- **The light turns itself off** after the printer idles a while. Always render from the Snapshot, never from what the user last clicked.
- **Fans ramp** over several seconds. After a `PUT`, the Snapshot shows the speed climbing/falling — nice to animate, but don't treat the lag as failure.
- **`force: true` mid-print:** the sliced file has its own per-layer/per-feature fan commands, which may override a manual change. Not yet observed on this printer, so keep the UI warning.

**Filament**
- **Colors** are 8-digit CSS hex with alpha (`#D3C5A3FF`), directly usable in CSS. `colors` is an array for multi-color filament; it's `[color]` otherwise.
- **`remaining_percent` is usually `null`** — currently unknown for all four Bambu spools in the AMS too, and always for external holders. Design for unknown.
- **External spool `slot` ids are 254 and 255** (Bambu's ids), not 0/1.

**Alerts**
- Shape: `{"name": "Mainboard alert", "code": "0500_0600_0002_0070", "severity": "serious", "raised_at": "Oct 29, 2026, 7:46 AM", "wiki_url": "https://wiki.bambulab.com/en/hms/home"}`.
- **`name`** is the part of the printer that raised it (falls back to "Printer alert"). There's no description text: the printer only sends a code.
- **`severity`** is `fatal`/`serious`/`common`/`info` or `null`. It and `name` are decoded best-effort from the code.
- **`raised_at`** is already display text (printer-local time), not ISO.
- **`wiki_url`** is always Bambu's HMS index page. Bambu has no per-code pages for the X2D (even Bambu's own per-code link redirects there).
- **No status field:** the printer only lists alerts that are currently active.

**Printer info**
- **`GET /printer`** can take up to ~3s the first time after a backend restart (it has to ask the printer for firmware versions).

## Not built yet

- **Print stage** (e.g. "Heating hotend", "Paused: nozzle clog"). Researched: most stage numbers map to known names, but four X2D startup stages are unnamed. Not in the API yet.
- **Model thumbnail.** Blocked: the X2D keeps print files on internal storage that the backend can't read over FTPS. Next step is testing with a USB drive inserted, or a port-6000 client. Leave a placeholder.
- Temperature control, movement, skipping objects: out of scope for now. (Skipping objects needs object ids from the print file, which we can't read yet.)
