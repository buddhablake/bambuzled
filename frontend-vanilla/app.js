import { html, render, useState, useEffect } from "./vendor/preact-htm.module.js";

// Override with ?api=http://host:port for a backend somewhere else.
const API_BASE = new URLSearchParams(location.search).get("api") || "http://localhost:8000";
const WS_URL = API_BASE.replace(/^http/, "ws") + "/events";

// --- Data ---------------------------------------------------------------------

async function api(path, options = {}) {
  const res = await fetch(API_BASE + path, { headers: { "Content-Type": "application/json" }, ...options });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || `${res.status} ${res.statusText}`);
  return body;
}

/** Live Snapshots from the backend WebSocket, reconnecting with backoff. */
function useSnapshot() {
  const [snapshot, setSnapshot] = useState(null);
  const [socketOpen, setSocketOpen] = useState(false);

  useEffect(() => {
    let ws, timer, stopped = false, delay = 1000;
    const connect = () => {
      ws = new WebSocket(WS_URL);
      ws.onopen = () => { delay = 1000; setSocketOpen(true); };
      ws.onmessage = (e) => setSnapshot(JSON.parse(e.data));
      ws.onclose = () => {
        setSocketOpen(false);
        if (stopped) return;
        timer = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 15000);
      };
    };
    connect();
    return () => { stopped = true; clearTimeout(timer); ws.close(); };
  }, []);

  return [snapshot, socketOpen];
}

/** GET `path` whenever `key` changes; skipped while `key` is null. Keeps the last good value on failure. */
function useResource(path, key) {
  const [data, setData] = useState(null);
  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    api(path).then((d) => !cancelled && setData(d)).catch(() => {});
    return () => { cancelled = true; };
  }, [key]);
  return data;
}

// --- Formatting -----------------------------------------------------------------

const show = (v, suffix = "") => (v === null || v === undefined ? "—" : `${v}${suffix}`);
const deg = (v) => (v === null || v === undefined ? "—" : `${Math.round(v)}°`);

function duration(min) {
  if (min === null || min === undefined) return "—";
  const h = Math.floor(min / 60);
  return h ? `${h}h ${min % 60}m` : `${min}m`;
}

const STATES = {
  IDLE: ["Idle", "neutral"],
  PREPARE: ["Preparing", "active"],
  RUNNING: ["Printing", "active"],
  PAUSE: ["Paused", "warn"],
  FINISH: ["Finished", "good"],
  FAILED: ["Failed", "bad"],
};

function wifiQuality(dbm) {
  if (dbm === null) return "";
  return dbm >= -60 ? "strong" : dbm >= -70 ? "fair" : "weak";
}

// --- Components -------------------------------------------------------------------

const Card = ({ title, wide, children }) => html`
  <section class=${`card ${wide ? "card--wide" : ""}`}>
    <h2 class="card__title">${title}</h2>
    ${children}
  </section>
`;

const Row = ({ label, children }) => html`
  <div class="row"><span class="row__label">${label}</span><span class="row__value">${children}</span></div>
`;

const Bar = ({ percent, tone = "good" }) => html`
  <div class="bar"><div class=${`bar__fill bar__fill--${tone}`} style=${{ width: `${percent || 0}%` }}></div></div>
`;

function JobCard({ status, job }) {
  const [label, tone] = STATES[status.state] || [status.state, "neutral"];
  return html`
    <${Card} title="Job">
      <span class=${`badge badge--${tone}`}>${label}</span>
      <p class="job-name">${status.job_name || "No job"}</p>
      <${Bar} percent=${status.progress_percent} tone=${tone === "bad" ? "bad" : "good"} />
      <${Row} label="Progress">${show(status.progress_percent, "%")}<//>
      <${Row} label="Remaining">${duration(status.remaining_minutes)}<//>
      <${Row} label="Layer">${status.total_layers ? `${show(status.layer)} / ${status.total_layers}` : "—"}<//>
      <${Row} label="Plate">${show(job?.plate)}<//>
      <${Row} label="Error code">${status.error_code || "None"}<//>
      ${job?.makerworld_url && html`
        <a class="link" href=${job.makerworld_url} target="_blank" rel="noopener">View on MakerWorld ↗</a>
      `}
    <//>
  `;
}

function TempValue({ t }) {
  return html`${deg(t.current)}${t.target ? html` <span class="muted">→ ${deg(t.target)}</span>` : ""}`;
}

function TemperaturesCard({ temps }) {
  return html`
    <${Card} title="Temperatures">
      ${temps.nozzles.map((n) => html`
        <${Row} label=${temps.nozzles.length > 1 ? `Nozzle ${n.id + 1}` : "Nozzle"}><${TempValue} t=${n} /><//>
      `)}
      <${Row} label="Bed"><${TempValue} t=${temps.bed} /><//>
      <${Row} label="Chamber"><${TempValue} t=${temps.chamber} /><//>
    <//>
  `;
}

function LightCard({ light }) {
  const [pending, setPending] = useState(null); // the state we asked for, until a Snapshot confirms it
  const [error, setError] = useState(null);

  useEffect(() => {
    if (pending && light.state === pending) setPending(null);
  }, [light.state, pending]);

  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => { setPending(null); setError("Printer didn't confirm the change"); }, 8000);
    return () => clearTimeout(t);
  }, [pending]);

  const toggle = async () => {
    const next = light.state === "on" ? "off" : "on";
    setError(null);
    setPending(next);
    try {
      await api("/light", { method: "PUT", body: JSON.stringify({ state: next }) });
    } catch (e) {
      setPending(null);
      setError(e.message);
    }
  };

  const on = light.state === "on";
  return html`
    <${Card} title="Chamber light">
      <div class="light">
        <span class=${`light__dot ${on ? "light__dot--on" : ""}`}></span>
        <span class="big">${light.state === "unknown" ? "Unknown" : on ? "On" : "Off"}</span>
      </div>
      <button class=${`button ${pending ? "button--busy" : ""}`} onClick=${toggle} disabled=${!!pending}>
        ${pending ? `Turning ${pending}…` : on ? "Turn off" : "Turn on"}
      </button>
      ${error && html`<p class="inline-error">${error}</p>`}
    <//>
  `;
}

// Same labels as the printer's touchscreen.
const FANS = [
  ["part", "Part"],
  ["chamber_left", "Chamber left"],
  ["chamber_right", "Chamber right"],
  ["exhaust", "Exhaust"],
];

const PRINTING_STATES = ["PREPARE", "RUNNING", "PAUSE"];
const FAN_CONFIRM_TOLERANCE = 2; // printer's reported % can land a point or two off the requested %
const FAN_CONFIRM_TIMEOUT_MS = 20000; // fans ramp over several seconds
const DEFAULT_ON_SPEED = 100; // used by the toggle until the fan has run at some other speed

function Fan({ name, label, actual, locked }) {
  const [draft, setDraft] = useState(null); // slider position while dragging
  const [target, setTarget] = useState(null); // speed we asked for, until the Snapshot reaches it
  const [error, setError] = useState(null);
  const [lastOn, setLastOn] = useState(DEFAULT_ON_SPEED); // speed the toggle restores when switching on

  useEffect(() => {
    // Skip while ramping toward our own request, or switching off would remember a mid-ramp-down speed.
    if (actual > 0 && target === null) setLastOn(actual);
  }, [actual, target]);

  useEffect(() => {
    if (target !== null && actual !== null && Math.abs(actual - target) <= FAN_CONFIRM_TOLERANCE) setTarget(null);
  }, [actual, target]);

  useEffect(() => {
    if (target === null) return;
    const t = setTimeout(() => { setTarget(null); setError(`Didn't reach ${target}%`); }, FAN_CONFIRM_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [target]);

  const send = async (speed) => {
    setDraft(null);
    if (speed === actual && target === null) return;
    setError(null);
    setTarget(speed);
    if (speed > 0) setLastOn(speed);
    try {
      await api(`/fans/${name}`, { method: "PUT", body: JSON.stringify({ speed_percent: speed }) });
    } catch (e) {
      setTarget(null);
      setError(e.message);
    }
  };

  const disabled = locked || actual === null;
  const sliderValue = draft ?? target ?? actual ?? 0;
  const on = (target ?? actual ?? 0) > 0; // reflects the pending request so a double click doesn't undo itself

  return html`
    <div class="fan">
      <${Row} label=${label}>
        ${show(actual, "%")}
        ${target !== null && html` <span class="muted">→ ${target}%</span>`}
      <//>
      <${Bar} percent=${actual} tone="info" />
      <div class="fan__controls">
        <input
          class="fan__slider"
          type="range" min="0" max="100" step="5"
          value=${sliderValue}
          disabled=${disabled}
          aria-label=${`${label} fan speed`}
          onInput=${(e) => setDraft(Number(e.target.value))}
          onChange=${(e) => send(Number(e.target.value))}
        />
        <span class="fan__draft">${sliderValue}%</span>
        <button
          class=${`toggle ${on ? "toggle--on" : ""}`}
          role="switch"
          aria-checked=${on}
          aria-label=${`${label} fan`}
          disabled=${disabled}
          onClick=${() => send(on ? 0 : lastOn)}
        >
          <span class="toggle__knob"></span>
        </button>
      </div>
      ${error && html`<p class="inline-error">${error}</p>`}
    </div>
  `;
}

function FansCard({ fans, state }) {
  const locked = PRINTING_STATES.includes(state);
  return html`
    <${Card} title="Fans">
      ${locked && html`<p class="muted note">Fan controls are locked while printing.</p>`}
      ${FANS.map(([key, label]) => html`
        <${Fan} key=${key} name=${key} label=${label} actual=${fans[key]} locked=${locked} />
      `)}
    <//>
  `;
}

function Spool({ spool, label }) {
  const bg = spool.colors.length > 1 ? `linear-gradient(90deg, ${spool.colors.join(", ")})` : spool.color;
  return html`
    <div class=${`spool ${spool.empty ? "spool--empty" : ""}`}>
      <div class="spool__swatch" style=${{ background: spool.empty ? "transparent" : bg }}></div>
      <div class="spool__label">${label}</div>
      <div class="spool__material">${spool.empty ? "Empty" : spool.material}</div>
      ${!spool.empty && html`
        ${spool.remaining_percent !== null && html`<div class="spool__meta">${spool.remaining_percent}% left</div>`}
        <div class="spool__meta">${show(spool.nozzle_temp_min)}–${show(spool.nozzle_temp_max, "°")}</div>
      `}
    </div>
  `;
}

function FilamentCard({ filament }) {
  return html`
    <${Card} title="Filament" wide>
      ${filament.ams_units.map((u) => {
        const letter = String.fromCharCode(65 + u.id); // Bambu labels AMS units A, B, C…
        return html`
          <div class="ams">
            <div class="ams__header">
              <strong>AMS ${letter}</strong>
              <span class="muted">${show(u.humidity_percent, "% humidity")} · ${deg(u.temperature)}</span>
            </div>
            <div class="spools">
              ${u.slots.map((s) => html`<${Spool} spool=${s} label=${`${letter}${s.slot + 1}`} />`)}
            </div>
          </div>
        `;
      })}
      ${filament.external.length > 0 && html`
        <div class="ams">
          <div class="ams__header"><strong>External</strong></div>
          <div class="spools">
            ${filament.external.map((s, i) => html`<${Spool} spool=${s} label=${`Ext ${i + 1}`} />`)}
          </div>
        </div>
      `}
    <//>
  `;
}

function AlertsCard({ alerts }) {
  return html`
    <${Card} title=${`Alerts (${alerts.length})`}>
      ${alerts.length === 0
        ? html`<p class="muted">All clear</p>`
        : alerts.map((a) => html`
            <div class="alert">
              <code>${a.code}</code>
              <span class="muted">${a.raised_at ? new Date(a.raised_at).toLocaleString() : "Unknown time"}</span>
            </div>
          `)}
    <//>
  `;
}

function PrinterCard({ info }) {
  if (!info) return html`<${Card} title="Printer"><p class="muted">Loading…</p><//>`;
  const storage = info.timelapse_storage;
  return html`
    <${Card} title="Printer">
      <${Row} label="Model">${show(info.model)}<//>
      <${Row} label="Firmware">
        ${show(info.firmware)}
        ${info.firmware_update_available && html` <span class="badge badge--warn">Update</span>`}
      <//>
      <${Row} label="Wi-Fi">${show(info.wifi_signal_dbm, " dBm")} <span class="muted">${wifiQuality(info.wifi_signal_dbm)}</span><//>
      ${info.nozzles.map((n) => html`
        <${Row} label=${`Nozzle ${n.id + 1}`}>${show(n.type)} · ${show(n.diameter_mm, " mm")}<//>
      `)}
      ${storage && html`
        <${Row} label="Timelapse storage">${storage.free_mb} of ${storage.total_mb} MB free<//>
        <${Bar} percent=${(100 * (storage.total_mb - storage.free_mb)) / storage.total_mb} tone="info" />
      `}
      <details class="modules">
        <summary>Modules (${info.modules.length})</summary>
        ${info.modules.map((m) => html`<${Row} label=${m.product_name || m.name}>${show(m.version)}<//>`)}
      </details>
    <//>
  `;
}

const CameraCard = () => html`
  <${Card} title="Camera" wide>
    <div class="camera">Camera feed coming soon</div>
  <//>
`;

function App() {
  const [snapshot, socketOpen] = useSnapshot();
  const online = snapshot?.connected === true;
  const status = snapshot?.status;

  const info = useResource("/printer", online ? "online" : null);
  const job = useResource("/job", online ? `${status.state}|${status.job_name}` : null);

  let banner = null;
  if (!socketOpen) banner = snapshot ? "Lost connection to the backend. Reconnecting…" : `Connecting to ${API_BASE}…`;
  else if (snapshot && !online) banner = "The backend is up but isn't connected to the printer.";

  const pill = !socketOpen ? ["Disconnected", "bad"] : online ? ["Live", "good"] : ["Printer offline", "warn"];

  return html`
    <header class="header">
      <h1 class="header__title">Bambuzled</h1>
      <span class=${`badge badge--${pill[1]}`}>${pill[0]}</span>
    </header>
    ${banner && html`<p class="banner">${banner}</p>`}
    ${online && html`
      <main class=${`grid ${socketOpen ? "" : "grid--stale"}`}>
        <${JobCard} status=${status} job=${job} />
        <${TemperaturesCard} temps=${snapshot.temperatures} />
        <${LightCard} light=${snapshot.light} />
        <${FilamentCard} filament=${snapshot.filament} />
        <${FansCard} fans=${snapshot.fans} state=${status.state} />
        <${AlertsCard} alerts=${snapshot.alerts} />
        <${PrinterCard} info=${info} />
        <${CameraCard} />
      </main>
    `}
  `;
}

render(html`<${App} />`, document.getElementById("app"));
