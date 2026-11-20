type Maybe<T> = T | null | undefined;

export const show = (v: Maybe<string | number>, suffix = "") =>
  v === null || v === undefined ? "—" : `${v}${suffix}`;

export const deg = (v: Maybe<number>) =>
  v === null || v === undefined ? "—" : `${Math.round(v)}°`;

export function duration(min: Maybe<number>) {
  if (min === null || min === undefined) return "—";
  const h = Math.floor(min / 60);
  return h ? `${h}h ${min % 60}m` : `${min}m`;
}

export type Tone = "neutral" | "active" | "good" | "warn" | "bad" | "info";

export const PRINT_STATES: Record<string, [label: string, tone: Tone]> = {
  IDLE: ["Idle", "neutral"],
  PREPARE: ["Preparing", "active"],
  RUNNING: ["Printing", "active"],
  PAUSE: ["Paused", "warn"],
  FINISH: ["Finished", "good"],
  FAILED: ["Failed", "bad"],
};

/** States where the backend refuses fan changes. */
export const PRINTING_STATES = ["PREPARE", "RUNNING", "PAUSE"];

type Sided = { id: number; side?: "left" | "right" | null };

/** "Left nozzle" / "Right nozzle" when the backend knows the side, else "Nozzle 1", "Nozzle 2". */
export const nozzleLabel = (n: Sided) =>
  n.side
    ? `${n.side === "left" ? "Left" : "Right"} nozzle`
    : `Nozzle ${n.id + 1}`;

/** Left before right (as you face the printer); falls back to id order. */
export const byNozzleSide = (a: Sided, b: Sided) =>
  a.side && b.side && a.side !== b.side
    ? a.side === "left"
      ? -1
      : 1
    : a.id - b.id;

export function wifiQuality(dbm: Maybe<number>) {
  if (dbm === null || dbm === undefined) return "";
  return dbm >= -60 ? "strong" : dbm >= -70 ? "fair" : "weak";
}
