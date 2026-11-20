"use client";

import { useEffect, useState } from "react";
import { api, eventsUrl, type Snapshot } from "./api";

/** Live Snapshots from the backend WebSocket, reconnecting with backoff. */
export function useSnapshot() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [socketOpen, setSocketOpen] = useState(false);

  useEffect(() => {
    let ws: WebSocket;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    let delay = 1000;

    const connect = () => {
      ws = new WebSocket(eventsUrl());
      ws.onopen = () => {
        delay = 1000;
        setSocketOpen(true);
      };
      ws.onmessage = (e) => setSnapshot(JSON.parse(e.data));
      ws.onclose = () => {
        setSocketOpen(false);
        if (stopped) return;
        timer = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 15000);
      };
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      ws.close();
    };
  }, []);

  return { snapshot, socketOpen };
}

/** GET `path` whenever `key` changes; skipped while `key` is null. Keeps the last good value on failure. */
export function useResource<T>(path: string, key: string | null) {
  const [data, setData] = useState<T | null>(null);

  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    api<T>(path)
      .then((d) => !cancelled && setData(d))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [path, key]);

  return data;
}

/**
 * Tracks a requested value until the live Snapshot confirms it.
 * Returns the pending request (or null) and an error if it times out or the request fails.
 */
export function usePendingRequest<T>(
  actual: T | null,
  isConfirmed: (actual: T | null, target: T) => boolean,
  timeoutMs: number,
) {
  const [target, setTarget] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Clear once confirmed, adjusting state during render (https://react.dev/learn/you-might-not-need-an-effect).
  if (target !== null && isConfirmed(actual, target)) setTarget(null);

  useEffect(() => {
    if (target === null) return;
    const t = setTimeout(() => {
      setTarget(null);
      setError("The printer didn't confirm the change");
    }, timeoutMs);
    return () => clearTimeout(t);
  }, [target, timeoutMs]);

  const run = async (value: T, request: () => Promise<unknown>) => {
    setError(null);
    setTarget(value);
    try {
      await request();
    } catch (e) {
      setTarget(null);
      setError((e as Error).message);
    }
  };

  return { target, error, run };
}
