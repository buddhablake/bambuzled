"use client";

import { setPrintSpeed, type SpeedLevel } from "@/lib/api";
import { usePendingRequest } from "@/lib/hooks";
import { cn } from "@/lib/utils";

// Same names as the printer's touchscreen.
const LEVELS: [SpeedLevel, string][] = [
  ["silent", "Silent"],
  ["standard", "Standard"],
  ["sport", "Sport"],
  ["ludicrous", "Ludicrous"],
];

/**
 * Four-way speed selector. The highlight follows what the printer reports
 * (status.speed_level); a clicked level shows as pending until the printer confirms it.
 */
export function SpeedControl({
  level,
  percent,
  disabled,
}: {
  level: SpeedLevel | null;
  percent: number | null;
  disabled?: boolean;
}) {
  const { target, error, run } = usePendingRequest<SpeedLevel>(
    level,
    (actual, t) => actual === t,
    15000,
  );

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between text-xs text-muted-foreground">
        <span>Speed</span>
        <span className="tabular-nums">
          {error ? (
            <span className="text-destructive">{error}</span>
          ) : percent !== null ? (
            `${percent}%`
          ) : (
            ""
          )}
        </span>
      </div>
      <div
        role="radiogroup"
        aria-label="Print speed"
        className="grid grid-cols-4 gap-1 rounded-lg bg-muted/50 p-0.5"
      >
        {LEVELS.map(([value, label]) => {
          const active = level === value;
          const pending = target === value;
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled || target !== null}
              onClick={() => !active && run(value, () => setPrintSpeed(value))}
              className={cn(
                "rounded-md px-1 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed",
                active
                  ? "bg-background text-foreground shadow-sm ring-1 ring-foreground/10"
                  : "text-muted-foreground",
                !active &&
                  !disabled &&
                  target === null &&
                  "hover:text-foreground",
                pending && "animate-pulse text-foreground",
                value === "ludicrous" && active && "text-amber-300",
              )}
            >
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
