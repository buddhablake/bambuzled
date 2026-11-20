"use client";

import { useEffect, useState } from "react";
import { Camera, Pause, Play, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, API_BASE, type Light } from "@/lib/api";
import { LightControl } from "./LightControl";
import { TimelapseControl } from "./TimelapseControl";
import { DashCard, ToneBadge } from "./parts";

type CameraState = "loading" | "live" | "paused" | "error";

const STATUS_POLL_MS = 4000;
const CONNECT_TIMEOUT_MS = 25000; // backend gives up after ~15s; this is a backstop

type CameraStatus = { streaming: boolean; error: string | null };

/**
 * Live printer camera as MJPEG from the backend (`<img src>` plays it natively).
 * The printer allows only a few camera viewers, so Pause releases ours; the
 * backend stops reading the camera ~30s after the last viewer leaves.
 */
export function CameraCard({
  light,
  timelapse,
  className,
}: {
  light: Light;
  timelapse: boolean | null;
  className?: string;
}) {
  const [state, setState] = useState<CameraState>("loading");
  const [error, setError] = useState<string | null>(null);
  // Bumped to force the <img> to reconnect.
  const [attempt, setAttempt] = useState(0);

  const start = () => {
    setError(null);
    setState("loading");
    setAttempt((n) => n + 1);
  };

  // An <img> can't read the error body, so ask the snapshot endpoint why.
  const onError = async () => {
    setState("error");
    try {
      const res = await fetch(`${API_BASE}/camera/snapshot`);
      const body = res.ok ? null : await res.json().catch(() => null);
      setError(
        body?.detail ??
          (res.ok
            ? "The stream dropped. Try reconnecting."
            : `${res.status} ${res.statusText}`),
      );
    } catch {
      setError("Can't reach the backend.");
    }
  };

  // An <img> stream that stalls or ends fires no event, so poll the backend's camera status while
  // connecting or live. The first check waits a beat so a new attempt isn't judged by the last one's error.
  useEffect(() => {
    if (state !== "loading" && state !== "live") return;
    let cancelled = false;
    const poll = setInterval(async () => {
      try {
        const st = await api<CameraStatus>("/camera/status");
        if (!cancelled && !st.streaming && st.error) {
          setState("error");
          setError(st.error);
        }
      } catch {
        // backend unreachable: the page-level banner covers that
      }
    }, STATUS_POLL_MS);
    const giveUp =
      state === "loading"
        ? setTimeout(() => !cancelled && onError(), CONNECT_TIMEOUT_MS)
        : undefined;
    return () => {
      cancelled = true;
      clearInterval(poll);
      clearTimeout(giveUp);
    };
  }, [state, attempt]);

  const badge =
    state === "live" ? (
      <ToneBadge tone="good">Live</ToneBadge>
    ) : state === "paused" ? (
      <ToneBadge tone="neutral">Paused</ToneBadge>
    ) : state === "error" ? (
      <ToneBadge tone="bad">Unavailable</ToneBadge>
    ) : (
      <ToneBadge tone="neutral">Connecting…</ToneBadge>
    );

  return (
    <DashCard title="Camera" icon={Camera} action={badge} className={className}>
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg bg-black text-muted-foreground">
        {(state === "loading" || state === "live") && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={attempt}
            src={`${API_BASE}/camera/stream?attempt=${attempt}`}
            alt="Printer camera"
            className="absolute inset-0 size-full object-contain"
            onLoad={() => setState("live")}
            onError={onError}
          />
        )}
        {state === "loading" && (
          <span className="animate-pulse">Connecting to the camera…</span>
        )}
        {state === "paused" && (
          <span className="flex flex-col items-center gap-2">
            <Camera className="size-8" /> Camera paused
          </span>
        )}
        {state === "error" && (
          <span className="flex max-w-md flex-col items-center gap-2 px-4 text-center">
            <Camera className="size-8" />
            {error ?? "Checking what went wrong…"}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {state === "live" || state === "loading" ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setState("paused")}
          >
            <Pause /> Pause
          </Button>
        ) : (
          <Button size="sm" variant="outline" onClick={start}>
            {state === "paused" ? <Play /> : <RotateCw />}{" "}
            {state === "paused" ? "Resume" : "Retry"}
          </Button>
        )}
        {state === "live" && (
          <Button size="sm" variant="ghost" onClick={start}>
            <RotateCw /> Reconnect
          </Button>
        )}
        <TimelapseControl enabled={timelapse} className="ml-auto" />
        <LightControl light={light} className="ml-3" />
      </div>
    </DashCard>
  );
}
