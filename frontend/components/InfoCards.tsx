"use client";

import { Cpu, ExternalLink, TriangleAlert } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import type { Alert, AlertSeverity, PrinterInfo } from "@/lib/api";
import {
  byNozzleSide,
  nozzleLabel,
  show,
  wifiQuality,
  type Tone,
} from "@/lib/format";
import { DashCard, Meter, ToneBadge } from "./parts";

const SEVERITY_TONES: Record<AlertSeverity, Tone> = {
  fatal: "bad",
  serious: "bad",
  common: "warn",
  info: "neutral",
};
const SEVERITY_ICON_COLORS: Record<Tone, string> = {
  bad: "text-destructive",
  warn: "text-amber-400",
  neutral: "text-muted-foreground",
  active: "text-sky-300",
  info: "text-sky-300",
  good: "text-primary",
};

export function AlertsCard({ alerts }: { alerts: Alert[] }) {
  return (
    <DashCard
      title="Alerts"
      icon={TriangleAlert}
      action={
        <ToneBadge tone={alerts.length ? "warn" : "good"}>
          {alerts.length || "None"}
        </ToneBadge>
      }
    >
      {alerts.length === 0 ? (
        <p className="text-muted-foreground">All clear</p>
      ) : (
        <ul className="divide-y">
          {alerts.map((a) => {
            const tone = a.severity ? SEVERITY_TONES[a.severity] : "warn";
            return (
              <li
                key={`${a.code}-${a.raised_at}`}
                className="flex items-start gap-2.5 py-2.5 first:pt-0 last:pb-0"
              >
                <TriangleAlert
                  className={`mt-0.5 size-4 shrink-0 ${SEVERITY_ICON_COLORS[tone]}`}
                />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{a.name}</span>
                    {a.severity && (
                      <ToneBadge tone={tone}>
                        {a.severity[0].toUpperCase() + a.severity.slice(1)}
                      </ToneBadge>
                    )}
                  </div>
                  <code className="font-mono text-[13px] text-muted-foreground">
                    {a.code}
                  </code>
                  {/* raised_at is already display text (printer-local time) from the backend. */}
                  <p className="text-muted-foreground">
                    {a.raised_at ?? "Unknown time"}
                  </p>
                  <a
                    className="inline-flex w-fit items-center gap-1 font-medium text-primary hover:underline"
                    href={a.wiki_url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Look up on Bambu wiki <ExternalLink className="size-3.5" />
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </DashCard>
  );
}

/** A small label-over-value block for the Printer strip. */
function Stat({
  label,
  title,
  children,
}: {
  label: string;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 flex-1" title={title}>
      <div className="truncate text-xs text-muted-foreground">{label}</div>
      <div className="truncate font-medium tabular-nums">{children}</div>
    </div>
  );
}

const gb = (mb: number) => `${(mb / 1024).toFixed(1)}`;

/** One-row strip (the card is 1 unit tall): model, firmware, Wi-Fi, nozzles, timelapse storage. */
export function PrinterCard({ info }: { info: PrinterInfo | null }) {
  if (!info) {
    return (
      <DashCard title="Printer" icon={Cpu} strip>
        <Skeleton className="h-9 w-full" />
      </DashCard>
    );
  }

  const storage = info.timelapse_storage;
  const nozzles = [...info.nozzles].sort(byNozzleSide);
  return (
    <DashCard
      title="Printer"
      icon={Cpu}
      strip
      action={
        info.firmware_update_available && (
          <ToneBadge tone="warn">Update available</ToneBadge>
        )
      }
    >
      <div className="grid flex-1 grid-cols-2 content-center gap-x-4 gap-y-3 @lg:flex @lg:items-center">
        <Stat label="Model">{show(info.model)}</Stat>
        <Stat
          label="Firmware"
          // Per-module versions don't fit the strip; they're on hover.
          title={info.modules
            .map((m) => `${m.product_name || m.name}: ${show(m.version)}`)
            .join("\n")}
        >
          {show(info.firmware)}
        </Stat>
        <Stat label="Wi-Fi">
          {show(info.wifi_signal_dbm, " dBm")}{" "}
          <span className="font-normal text-muted-foreground">
            {wifiQuality(info.wifi_signal_dbm)}
          </span>
        </Stat>
        <Stat
          label="Nozzles"
          title={nozzles
            .map(
              (n) =>
                `${nozzleLabel(n)}: ${show(n.type)} · ${show(n.diameter_mm, " mm")}`,
            )
            .join("\n")}
        >
          {nozzles.map((n) => show(n.diameter_mm, "")).join(" / ")} mm
        </Stat>
        {storage && (
          <Stat label="Timelapse storage">
            {gb(storage.free_mb)} / {gb(storage.total_mb)} GB free
            <Meter
              percent={
                (100 * (storage.total_mb - storage.free_mb)) / storage.total_mb
              }
              tone="info"
              className="mt-1"
            />
          </Stat>
        )}
      </div>
    </DashCard>
  );
}
