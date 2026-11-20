"use client";

import { useEffect, useState } from "react";
import { Dices, ExternalLink, ImageOff, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import { api, API_BASE, type DailyPrint } from "@/lib/api";
import { show } from "@/lib/format";
import { DashCard, Row } from "./parts";

// The backend picks once per day and caches it, so re-checking hourly is free and catches the day rollover.
const REFRESH_MS = 60 * 60 * 1000;

const compact = (n: number | null) =>
  n === null ? "—" : Intl.NumberFormat("en", { notation: "compact" }).format(n);

/** A random trending MakerWorld model, picked once per day by the backend (via FetchLayer). */
export function DailyPrintCard({ className }: { className?: string }) {
  const [print, setPrint] = useState<DailyPrint | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  // Swap today's pick for a new one now. On failure the current pick stays and the error shows under it.
  const refresh = async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      setPrint(
        await api<DailyPrint>("/daily-print/refresh", { method: "POST" }),
      );
      setError(null);
    } catch (e) {
      setRefreshError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api<DailyPrint>("/daily-print")
        .then((p) => {
          if (cancelled) return;
          setPrint(p);
          setError(null);
        })
        .catch((e) => !cancelled && setError((e as Error).message));
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  return (
    <DashCard
      title="Print of the day"
      icon={Dices}
      className={className}
      action={
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Pick a different model"
                disabled={refreshing}
                onClick={refresh}
              />
            }
          >
            <RefreshCw className={refreshing ? "animate-spin" : undefined} />
          </TooltipTrigger>
          <TooltipContent side="bottom">
            Pick a different model (uses about 2 FetchLayer credits)
          </TooltipContent>
        </Tooltip>
      }
    >
      {!print ? (
        error ? (
          <p className="text-muted-foreground">Unavailable: {error}</p>
        ) : (
          <Skeleton className="min-h-0 w-full flex-1 rounded-lg" />
        )
      ) : (
        <>
          <a
            href={print.url}
            target="_blank"
            rel="noopener noreferrer"
            className="relative block min-h-24 flex-1 overflow-hidden rounded-lg bg-muted"
          >
            {print.has_cover ? (
              // Served by our backend (cached from MakerWorld's CDN); the model id in the query busts the browser cache.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`${API_BASE}/daily-print/cover?id=${print.model_id}`}
                alt={print.title}
                className="absolute inset-0 size-full object-cover transition-transform hover:scale-[1.02]"
              />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center text-muted-foreground">
                <ImageOff className="size-6" />
              </div>
            )}
          </a>
          <p className="line-clamp-2 text-base leading-snug font-semibold">
            {print.title}
          </p>
          {refreshError && (
            <p className="line-clamp-2 text-xs text-destructive">
              Couldn&apos;t refresh: {refreshError}
            </p>
          )}
          <Row label="Designer">
            {print.designer_url ? (
              <a
                className="hover:underline"
                href={print.designer_url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {show(print.designer_name)}
              </a>
            ) : (
              show(print.designer_name)
            )}
          </Row>
          <Row label="Likes · Prints">
            {compact(print.likes)} · {compact(print.prints)}
          </Row>
          <Row label="License">{show(print.license)}</Row>
          <a
            className="mt-1 inline-flex w-fit items-center gap-1 font-medium text-primary hover:underline"
            href={print.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            View on MakerWorld <ExternalLink className="size-3.5" />
          </a>
        </>
      )}
    </DashCard>
  );
}
