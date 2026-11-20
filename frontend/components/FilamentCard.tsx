"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Droplets,
  Layers,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  loadFilament,
  unloadFilament,
  type Filament,
  type Spool,
} from "@/lib/api";
import { deg, PRINTING_STATES, show } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DashCard } from "./parts";

// Loading heats the nozzle, cuts/retracts the old filament and purges: give it a few minutes.
const ACTION_TIMEOUT_MS = 5 * 60 * 1000;

const LOADED_LABEL = {
  left: "Left nozzle",
  right: "Right nozzle",
  nozzle: "Loaded",
} as const;

/** A load/unload in flight, tracked until the printer's report shows it done. */
type Pending = { kind: "load" | "unload"; amsId: number; slot: number };

/** One slot: the color swatch stretches to fill the card's height; text sits underneath. */
function SpoolTile({
  spool,
  label,
  status,
}: {
  spool: Spool;
  label: string;
  status?: string;
}) {
  const background =
    spool.colors.length > 1
      ? `linear-gradient(180deg, ${spool.colors.join(", ")})`
      : (spool.color ?? undefined);
  return (
    <div
      className={cn(
        "flex size-full min-h-0 min-w-0 flex-col gap-1.5 text-left",
        spool.empty && "text-muted-foreground",
      )}
    >
      <div
        className={cn(
          "relative min-h-6 flex-1 rounded-md",
          spool.empty
            ? "border border-dashed"
            : "ring-1 ring-foreground/10 ring-inset",
          spool.loaded_in &&
            "ring-2 ring-primary ring-offset-2 ring-offset-card",
        )}
        style={spool.empty ? undefined : { background }}
      >
        {spool.loaded_in && (
          <span className="absolute top-1 left-1 rounded bg-background/85 px-1 text-[10px] font-medium text-primary">
            {LOADED_LABEL[spool.loaded_in]}
          </span>
        )}
      </div>
      <div className="min-w-0 leading-tight">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="truncate font-semibold">
          {spool.empty ? "Empty" : spool.material}
        </div>
        <div
          className={cn(
            "h-4 truncate text-xs",
            status ? "animate-pulse text-primary" : "text-muted-foreground",
          )}
        >
          {status ??
            (!spool.empty &&
              (spool.remaining_percent !== null
                ? `${spool.remaining_percent}% left`
                : `${show(spool.nozzle_temp_min)}–${show(spool.nozzle_temp_max, "°")}`))}
        </div>
      </div>
    </div>
  );
}

/** AMS slot with a Load / Unload menu (only between prints, and not for empty slots). */
function AmsSlot({
  spool,
  label,
  amsId,
  enabled,
  pending,
  onAction,
}: {
  spool: Spool;
  label: string;
  amsId: number;
  enabled: boolean;
  pending: Pending | null;
  onAction: (p: Pending) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mine =
    pending &&
    pending.amsId === amsId &&
    (pending.kind === "unload" || pending.slot === spool.slot);
  const status = mine
    ? pending.kind === "load"
      ? "Loading…"
      : "Unloading…"
    : undefined;
  const tile = <SpoolTile spool={spool} label={label} status={status} />;
  if (!enabled || (spool.empty && !spool.loaded_in)) return tile;

  const run = async (kind: Pending["kind"]) => {
    setError(null);
    try {
      await onAction({ kind, amsId, slot: spool.slot });
      setOpen(false);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="size-full min-h-0 min-w-0 rounded-md transition-opacity hover:opacity-85"
            aria-label={`${label}: ${spool.empty ? "empty" : spool.material} — filament actions`}
          />
        }
      >
        {tile}
      </PopoverTrigger>
      <PopoverContent className="w-56">
        <p className="font-medium">
          {label} · {spool.empty ? "Empty" : spool.material}
        </p>
        {spool.loaded_in ? (
          <Button
            size="sm"
            variant="outline"
            disabled={!!pending}
            onClick={() => run("unload")}
          >
            <ArrowUpFromLine /> Unload
          </Button>
        ) : (
          <Button size="sm" disabled={!!pending} onClick={() => run("load")}>
            <ArrowDownToLine /> Load into printer
          </Button>
        )}
        <p className="text-xs text-muted-foreground">
          {spool.loaded_in
            ? "Retracts this filament back into the AMS."
            : `Heats to about ${Math.round(((spool.nozzle_temp_min ?? 210) + (spool.nozzle_temp_max ?? 230)) / 2)}°, swaps out whatever is loaded, and purges. Takes a few minutes.`}
        </p>
        {error && <p className="text-xs text-destructive">{error}</p>}
      </PopoverContent>
    </Popover>
  );
}

/** A labelled group of slots; groups sit side by side, each as wide as its slot count. */
function SpoolGroup({
  title,
  meta,
  slots,
  children,
}: {
  title: string;
  meta?: ReactNode;
  slots: number;
  children: ReactNode;
}) {
  return (
    <div
      className="flex min-h-0 min-w-0 flex-col gap-2"
      style={{ flex: `${slots} 1 0` }}
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium">{title}</span>
        {meta && (
          <span className="flex items-center gap-1 text-muted-foreground">
            {meta}
          </span>
        )}
      </div>
      <div
        className="grid min-h-0 flex-1 gap-2"
        style={{ gridTemplateColumns: `repeat(${slots}, minmax(0, 1fr))` }}
      >
        {children}
      </div>
    </div>
  );
}

export function FilamentCard({
  filament,
  printState,
  className,
}: {
  filament: Filament;
  printState: string;
  className?: string;
}) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const idle = !PRINTING_STATES.includes(printState);

  // Done when the printer's report agrees: the slot is loaded (load) or nothing from that AMS is (unload).
  const unit =
    pending && filament.ams_units.find((u) => u.id === pending.amsId);
  const done =
    pending &&
    unit &&
    (pending.kind === "load"
      ? !!unit.slots.find((s) => s.slot === pending.slot)?.loaded_in
      : unit.slots.every((s) => !s.loaded_in));
  if (done) setPending(null); // adjust state during render; see hooks.ts usePendingRequest

  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => {
      setPending(null);
      setError(
        `The printer didn't confirm the ${pending.kind} within 5 minutes. Check the printer's screen.`,
      );
    }, ACTION_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [pending]);

  const onAction = async (p: Pending) => {
    setError(null);
    await (p.kind === "load"
      ? loadFilament(p.amsId, p.slot)
      : unloadFilament(p.amsId)); // throws → shown in the menu
    setPending(p);
  };

  return (
    <DashCard
      title="Filament"
      icon={Layers}
      className={className}
      action={
        error && (
          <span
            className="max-w-64 truncate text-xs text-destructive"
            title={error}
          >
            {error}
          </span>
        )
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 @lg:flex-row @lg:gap-4">
        {filament.ams_units.map((u) => {
          const letter = String.fromCharCode(65 + u.id); // Bambu labels AMS units A, B, C…
          return (
            <SpoolGroup
              key={u.id}
              title={`AMS ${letter}`}
              slots={u.slots.length}
              meta={
                <>
                  <Droplets className="size-3" />
                  {show(u.humidity_percent, "%")} · {deg(u.temperature)}
                </>
              }
            >
              {u.slots.map((s) => (
                <AmsSlot
                  key={s.slot}
                  spool={s}
                  label={`${letter}${s.slot + 1}`}
                  amsId={u.id}
                  enabled={idle}
                  pending={pending}
                  onAction={onAction}
                />
              ))}
            </SpoolGroup>
          );
        })}
        {filament.external.length > 0 && (
          <SpoolGroup title="External" slots={filament.external.length}>
            {/* Loading from an external spool needs hands-on steps at the printer, so no menu here. */}
            {filament.external.map((s, i) => (
              <SpoolTile key={s.slot} spool={s} label={`Ext ${i + 1}`} />
            ))}
          </SpoolGroup>
        )}
      </div>
    </DashCard>
  );
}
