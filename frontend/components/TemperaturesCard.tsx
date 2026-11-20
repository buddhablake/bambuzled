"use client";

import { useState } from "react";
import { Flame, Snowflake, Thermometer } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  setBedTarget,
  setNozzleTarget,
  type NozzleSide,
  type Temperature,
  type Temperatures,
} from "@/lib/api";
import { byNozzleSide, deg, nozzleLabel, PRINTING_STATES } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DashCard } from "./parts";

// Common filament preheat targets (°C). Applied to every nozzle and the bed.
const PRESETS: { name: string; nozzle: number; bed: number }[] = [
  { name: "PLA", nozzle: 220, bed: 60 },
  { name: "PETG", nozzle: 240, bed: 70 },
  { name: "ABS / ASA", nozzle: 260, bed: 90 },
  { name: "TPU", nozzle: 230, bed: 40 },
];

/** A heater the user can set: one nozzle or the bed. */
type Heater = {
  label: string;
  max: number;
  quick: number[];
  set: (target: number) => Promise<unknown>;
};

const nozzleHeater = (side: NozzleSide | null, label: string): Heater => ({
  label,
  max: 300,
  quick: [200, 220, 240, 260],
  // Single-nozzle printers report no side; the backend's fallback targets the one nozzle either way.
  set: (t) => setNozzleTarget(side ?? "right", t),
});
const BED: Heater = {
  label: "Bed",
  max: 120,
  quick: [40, 60, 70, 90],
  set: setBedTarget,
};

/** Shows one reading; when `heater` is given (and not printing), clicking opens a target editor. */
function TempTile({
  label,
  t,
  heater,
}: {
  label: string;
  t: Temperature;
  heater?: Heater;
}) {
  const heating = !!t.target;
  const tile = (
    <>
      <span className="truncate text-xs text-muted-foreground">{label}</span>
      <div>
        <p
          className={cn(
            "text-3xl leading-none font-semibold tabular-nums",
            !heating && "text-foreground/80",
          )}
        >
          {deg(t.current)}
        </p>
        <p className="mt-1 h-4 text-xs text-muted-foreground tabular-nums">
          {heating ? `→ ${deg(t.target)}` : ""}
        </p>
      </div>
    </>
  );
  const tileClass =
    "flex min-h-0 flex-col justify-between rounded-lg border bg-muted/30 p-2.5 text-left";
  if (!heater) return <div className={tileClass}>{tile}</div>;
  return (
    <TargetEditor heater={heater} current={t.target ?? 0}>
      <button
        type="button"
        className={cn(
          tileClass,
          "transition-colors hover:border-foreground/30 hover:bg-muted/60",
        )}
      >
        {tile}
      </button>
    </TargetEditor>
  );
}

/** Popover to set one heater's target: quick picks, a custom value, or off. */
function TargetEditor({
  heater,
  current,
  children,
}: {
  heater: Heater;
  current: number;
  children: React.ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(String(current || ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = async (target: number) => {
    setBusy(true);
    setError(null);
    try {
      await heater.set(target);
      setOpen(false); // the tile shows the new target once the printer reports it
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const custom = Number(value);
  const customValid =
    value !== "" &&
    Number.isInteger(custom) &&
    custom >= 0 &&
    custom <= heater.max;

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setValue(String(current || ""));
          setError(null);
        }
      }}
    >
      <PopoverTrigger render={children} />
      <PopoverContent className="w-64">
        <p className="font-medium">{heater.label} target</p>
        <div className="grid grid-cols-4 gap-1.5">
          {heater.quick.map((q) => (
            <Button
              key={q}
              size="sm"
              variant={current === q ? "secondary" : "outline"}
              disabled={busy}
              onClick={() => apply(q)}
            >
              {q}°
            </Button>
          ))}
        </div>
        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (customValid) apply(custom);
          }}
        >
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={heater.max}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={`0–${heater.max}`}
            aria-label={`${heater.label} target in °C`}
            className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          />
          <Button type="submit" size="sm" disabled={busy || !customValid}>
            Set
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy || current === 0}
            onClick={() => apply(0)}
          >
            Off
          </Button>
        </form>
        {error && <p className="text-xs text-destructive">{error}</p>}
      </PopoverContent>
    </Popover>
  );
}

/** Header menu: preheat every nozzle and the bed for a filament, or turn everything off. */
function PreheatMenu({
  heaters,
}: {
  heaters: { nozzles: Heater[]; bed: Heater };
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = async (nozzle: number, bed: number) => {
    setBusy(true);
    setError(null);
    try {
      await Promise.all([
        ...heaters.nozzles.map((h) => h.set(nozzle)),
        heaters.bed.set(bed),
      ]);
      setOpen(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button size="xs" variant="outline" />}>
        <Flame /> Preheat
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60">
        <p className="text-xs text-muted-foreground">
          Sets every nozzle and the bed.
        </p>
        <div className="flex flex-col gap-1">
          {PRESETS.map((p) => (
            <Button
              key={p.name}
              size="sm"
              variant="ghost"
              className="justify-between"
              disabled={busy}
              onClick={() => apply(p.nozzle, p.bed)}
            >
              <span>{p.name}</span>
              <span className="text-muted-foreground tabular-nums">
                {p.nozzle}° / {p.bed}°
              </span>
            </Button>
          ))}
          <Button
            size="sm"
            variant="ghost"
            className="justify-start"
            disabled={busy}
            onClick={() => apply(0, 0)}
          >
            <Snowflake /> Cool down (all off)
          </Button>
        </div>
        {error && <p className="text-xs text-destructive">{error}</p>}
      </PopoverContent>
    </Popover>
  );
}

export function TemperaturesCard({
  temps,
  printState,
}: {
  temps: Temperatures;
  printState: string;
}) {
  // Preheat is for between prints; the backend refuses changes during one.
  const editable = !PRINTING_STATES.includes(printState);
  const nozzles = [...temps.nozzles].sort(byNozzleSide);
  const nozzleHeaters = nozzles.map((n) => {
    const label = nozzles.length > 1 ? nozzleLabel(n) : "Nozzle";
    return { n, label, heater: nozzleHeater(n.side, label) };
  });

  return (
    <DashCard
      title="Temperatures"
      icon={Thermometer}
      action={
        editable && (
          <PreheatMenu
            heaters={{ nozzles: nozzleHeaters.map((h) => h.heater), bed: BED }}
          />
        )
      }
    >
      <div className="grid min-h-0 flex-1 auto-rows-fr grid-cols-2 gap-2">
        {nozzleHeaters.map(({ n, label, heater }) => (
          <TempTile
            key={n.id}
            label={label}
            t={n}
            heater={editable ? heater : undefined}
          />
        ))}
        <TempTile
          label="Bed"
          t={temps.bed}
          heater={editable ? BED : undefined}
        />
        <TempTile label="Chamber" t={temps.chamber} />
      </div>
    </DashCard>
  );
}
