"use client";

import { useState } from "react";
import { Snowflake } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  startCooldown,
  stopCooldown,
  type CooldownStatus,
} from "@/lib/api";
import { usePendingRequest } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { Meter } from "./parts";

const MINUTES = [1, 5, 10];

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/**
 * Fans card header button for a timed chamber cooldown (both chamber fans at 100%, then back).
 * Idle: pick 1/5/10 min to start. Running: shows the countdown; add time or stop.
 * The timer runs on the backend, so closing the page doesn't affect it.
 */
export function CooldownControl({
  cooldown,
}: {
  cooldown: CooldownStatus | null;
}) {
  const [open, setOpen] = useState(false);
  const running = cooldown !== null;
  // Starting/stopping shows up in the next Snapshot; keep the buttons disabled until it does.
  const { target, error, run } = usePendingRequest<boolean>(
    running,
    (actual, want) => actual === want,
    8000,
  );
  const busy = target !== null;

  // Starts, or adds time to the running cooldown (then the pending state clears at once).
  const add = (minutes: number) => run(true, () => startCooldown(minutes));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size="xs"
            variant={running ? "secondary" : "outline"}
            className={cn(running && "text-sky-300 tabular-nums")}
          />
        }
      >
        <Snowflake className={cn(running && "motion-safe:animate-spin [animation-duration:3s]")} />
        {running
          ? cooldown.remaining_seconds > 0
            ? clock(cooldown.remaining_seconds)
            : "Finishing…"
          : "Cool down"}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64">
        {running ? (
          <>
            <div className="flex items-baseline justify-between">
              <p className="font-medium">Cooling the chamber</p>
              <p className="text-lg font-semibold text-sky-300 tabular-nums">
                {clock(cooldown.remaining_seconds)}
              </p>
            </div>
            <Meter
              className="[&_[data-slot=progress-indicator]]:bg-sky-400"
              percent={
                cooldown.total_seconds
                  ? (100 * cooldown.remaining_seconds) / cooldown.total_seconds
                  : 0
              }
            />
            <p className="text-xs text-muted-foreground">Add time</p>
            <div className="grid grid-cols-3 gap-1.5">
              {MINUTES.map((m) => (
                <Button
                  key={m}
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => add(m)}
                >
                  +{m} min
                </Button>
              ))}
            </div>
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive"
              disabled={busy}
              onClick={() => run(false, stopCooldown)}
            >
              Stop now
            </Button>
          </>
        ) : (
          <>
            <p className="font-medium">Chamber cooldown</p>
            <p className="text-xs text-muted-foreground">
              Runs both chamber fans at 100%, then sets them back to their
              current speeds. Keeps going if you close this page.
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              {MINUTES.map((m) => (
                <Button
                  key={m}
                  size="sm"
                  disabled={busy}
                  onClick={() => add(m)}
                >
                  {m} min
                </Button>
              ))}
            </div>
          </>
        )}
        {error && <p className="text-xs text-destructive">{error}</p>}
      </PopoverContent>
    </Popover>
  );
}
