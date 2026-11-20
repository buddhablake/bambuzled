# Bambuzled

A local dashboard for a Bambu Lab printer (built for the X2D). A FastAPI backend holds one connection to the printer over your LAN, and a Next.js frontend shows live status: camera, job progress, temperatures, fans, filament and alerts. It also has controls (pause/resume/stop, speed, preheat, fans, light, filament load/unload) and a daily random MakerWorld "print of the day".

Everything runs on your own machine. The printer is reached over your local network, and nothing goes through Bambu's cloud.

## Requirements

- macOS or Linux, with **Python 3.12+** and **Node.js 20+**
- **ffmpeg**, for the camera feed (`brew install ffmpeg` on macOS)
- A Bambu Lab printer on the same network, with these from its touchscreen:
  - its **IP address** and **access code** (Settings → Network)
  - its **serial number** (Settings → Device)
  - **LAN Only Liveview** turned on, for the camera (Settings → Network or General). Full LAN-only mode is *not* needed.
- Optional: a [FetchLayer](https://fetchlayer.dev/makerworld-api) API key for the "Print of the day" card

## Install

```bash
git clone https://github.com/<your-account>/bambuzled.git
cd bambuzled

# Backend
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env        # then edit .env (see below)
cd ..

# Frontend
cd frontend
npm install
cd ..
```

Fill in `backend/.env`:

```
PRINTER_IP=192.168.1.50
PRINTER_ACCESS_CODE=12345678
PRINTER_SERIAL=01S00A000000000
FETCHLAYER_API_KEY=ss-your-key    # optional
```

`.env` holds your printer's credentials and is git-ignored. Never commit it.

## Start

Use two terminals.

```bash
# 1. Backend (http://localhost:8000; API docs at /docs)
cd backend
source .venv/bin/activate
uvicorn main:app --reload
```

```bash
# 2. Frontend (http://localhost:3000)
cd frontend
npm run dev
```

Open **http://localhost:3000**.

- The backend reloads by itself when its code changes, but **not** when `.env` changes. Restart it after editing `.env`.
- If the frontend runs somewhere other than `localhost:3000` / `:5173`, add its origin to `FRONTEND_ORIGINS` in `backend/.env`.

## Run with Docker

Fill in `backend/.env` as above (set `TZ` too), then:

```bash
docker compose up -d --build
```

Open **http://localhost:8080** (set `BAMBUZLED_PORT` to use another port). Caddy serves the dashboard and proxies the backend under `/api` on the same address, so it also works from other devices, e.g. over Tailscale. Only one port is exposed. The daily print cache lives in the `daily-print` volume.

## Notes

- **Controls command a real printer.** Pause, stop, fans, temperatures and filament changes act immediately. Stop asks for confirmation, but try new controls on a test print first.
- **Camera stuck or "not sending video":** the printer only allows a few camera viewers (Bambu Studio and Bambu Handy count). Close one and press Retry. Firmware updates can switch LAN Only Liveview off again.
- **Layout:** drag a card by its grip (⋮⋮) to rearrange the dashboard. The order is saved in your browser, and **Reset layout** restores the default.
- **More detail:** API behavior and printer quirks are in [`backend/FRONTEND_HANDOFF.md`](backend/FRONTEND_HANDOFF.md).
