"use client";

import { useState } from "react";
import { Pause, Play, Square, TriangleAlert } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { controlPrint, type Status } from "@/lib/api";
import { PRINTING_STATES } from "@/lib/format";
import { usePendingRequest } from "@/lib/hooks";
import { SpeedControl } from "./SpeedControl";

// What status.state should become after each command. "STOPPED" = any non-printing state
// (the X2D's exact post-stop state, FAILED or IDLE, hasn't been observed yet).
type Expected = "PAUSE" | "RUNNING" | "STOPPED";
const CONFIRM_TIMEOUT_MS = 30000; // the printer may finish its current move before pausing

/** Speed selector, Pause/Resume toggle and Stop (with confirmation). Renders nothing unless a print is in progress. */
export function PrintControls({ status }: { status: Status }) {
  const { state, job_name: jobName } = status;
  const [confirmStop, setConfirmStop] = useState(false);
  const { target, error, run } = usePendingRequest<Expected>(
    state as Expected,
    (actual, expected) =>
      expected === "STOPPED"
        ? !PRINTING_STATES.includes(actual ?? "")
        : actual === expected,
    CONFIRM_TIMEOUT_MS,
  );

  if (!PRINTING_STATES.includes(state) && !target) return null;

  const paused = state === "PAUSE";
  const busy = target !== null;
  const stop = () => {
    setConfirmStop(false);
    run("STOPPED", () => controlPrint("stop"));
  };

  return (
    <div className="flex flex-col gap-2">
      <SpeedControl
        level={status.speed_level}
        percent={status.speed_percent}
        disabled={busy}
      />
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          className="flex-1"
          // Pause only works once the print is actually running (not during the startup routine).
          disabled={busy || (!paused && state !== "RUNNING")}
          onClick={() =>
            paused
              ? run("RUNNING", () => controlPrint("resume"))
              : run("PAUSE", () => controlPrint("pause"))
          }
        >
          {paused ? <Play /> : <Pause />}
          {target === "PAUSE"
            ? "Pausing…"
            : target === "RUNNING"
              ? "Resuming…"
              : paused
                ? "Resume"
                : "Pause"}
        </Button>
        <Button
          size="sm"
          variant="destructive"
          className="flex-1"
          disabled={busy}
          onClick={() => setConfirmStop(true)}
        >
          <Square />
          {target === "STOPPED" ? "Stopping…" : "Stop"}
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}

      <AlertDialog open={confirmStop} onOpenChange={setConfirmStop}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia className="bg-destructive/10 text-destructive">
              <TriangleAlert />
            </AlertDialogMedia>
            <AlertDialogTitle>Stop this print?</AlertDialogTitle>
            <AlertDialogDescription>
              {jobName ? (
                <>&ldquo;{jobName}&rdquo; will be cancelled.</>
              ) : (
                "The current print will be cancelled."
              )}{" "}
              To continue later, pause instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <p className="flex items-center gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
            <TriangleAlert className="size-4 shrink-0" />
            This action cannot be undone.
          </p>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep printing</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={stop}>
              Stop print
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
