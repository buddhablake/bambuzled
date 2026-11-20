"use client";

import { Clapperboard } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { setTimelapse } from "@/lib/api";
import { usePendingRequest } from "@/lib/hooks";
import { cn } from "@/lib/utils";

/** Onboard timelapse on/off (under the camera feed). Renders from the Snapshot, flips immediately while pending. */
export function TimelapseControl({
  enabled,
  className,
}: {
  enabled: boolean | null;
  className?: string;
}) {
  const { target, error, run } = usePendingRequest<boolean>(
    enabled,
    (actual, t) => actual === t,
    10000,
  );
  const shown = target ?? enabled ?? false;
  return (
    <div
      className={cn("flex items-center gap-2", className)}
      title={error ?? undefined}
    >
      <Clapperboard
        className={cn(
          "size-4",
          error ? "text-destructive" : "text-muted-foreground",
        )}
      />
      <span className="text-muted-foreground">
        {target !== null ? "Timelapse…" : "Timelapse"}
      </span>
      <Switch
        checked={shown}
        onCheckedChange={(on) => run(on, () => setTimelapse(on))}
        disabled={enabled === null || target !== null}
        aria-label="Onboard timelapse"
      />
    </div>
  );
}
