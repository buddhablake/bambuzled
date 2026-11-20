"use client";

import { Lightbulb, LightbulbOff } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { setLight, type Light, type LightState } from "@/lib/api";
import { usePendingRequest } from "@/lib/hooks";
import { cn } from "@/lib/utils";

/** Compact chamber-light toggle (lives under the camera feed). */
export function LightControl({
  light,
  className,
}: {
  light: Light;
  className?: string;
}) {
  // Render from the Snapshot, not the click: the printer turns the light off by itself when idle.
  const {
    target: pending,
    error,
    run,
  } = usePendingRequest<LightState | "unknown">(
    light.state,
    (actual, target) => actual === target,
    8000,
  );

  const on = light.state === "on";
  const switchOn = (pending ?? light.state) === "on"; // flip immediately; snaps back if the printer doesn't confirm
  const Icon = on ? Lightbulb : LightbulbOff;

  const toggle = () => {
    const next: LightState = on ? "off" : "on";
    run(next, () => setLight(next));
  };

  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      {error && <span className="text-destructive">{error}</span>}
      <div
        className={cn(
          "flex size-8 items-center justify-center rounded-full transition-colors",
          on
            ? "bg-amber-400/20 text-amber-500"
            : "bg-muted text-muted-foreground",
        )}
      >
        <Icon className="size-4" />
      </div>
      <span className="text-muted-foreground">
        {pending
          ? `Turning ${pending}…`
          : `Chamber light${light.state === "unknown" ? " (unknown)" : ""}`}
      </span>
      <Switch
        checked={switchOn}
        onCheckedChange={toggle}
        disabled={!!pending}
        aria-label="Chamber light"
      />
    </div>
  );
}
