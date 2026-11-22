"use client";

import { RotateCcw, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { API_BASE, type PrinterInfo, type Snapshot } from "@/lib/api";
import { useCardOrder } from "@/lib/card-order";
import type { CardSize } from "@/lib/grid";
import { useResource, useSnapshot } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { FansCard } from "./FansCard";
import { FilamentCard } from "./FilamentCard";
import { DailyPrintCard } from "./DailyPrintCard";
import { CameraCard } from "./CameraCard";
import { AlertsCard, PrinterCard } from "./InfoCards";
import { JobCard } from "./JobCard";
import { Logo } from "./Logo";
import { type GridItem, SortableGrid } from "./SortableGrid";
import { ToneBadge } from "./parts";
import { TemperaturesCard } from "./TemperaturesCard";

// Card sizes in grid units (w × h; see lib/grid.ts). The default order packs a
// 6-wide board with no holes (cards fill left to right, top to bottom):
//
//   camera  camera  camera  camera  job     job
//   camera  camera  camera  camera  job     job
//   camera  camera  camera  camera  temps   temps
//   fans    fans    alerts  alerts  temps   temps
//   fans    fans    alerts  alerts  daily   daily
//   filam.  filam.  filam.  filam.  daily   daily
//   filam.  filam.  filam.  filam.  daily   daily
//   printer printer printer printer printer printer   (½ unit tall)
//
// Drag a card's grip to rearrange; the order is saved in this browser.
const CARD_SIZES = {
  camera: { w: 4, h: 3, phone: { w: 2, h: 2 } },
  job: { w: 2, h: 2 },
  temperatures: { w: 2, h: 2 },
  fans: { w: 2, h: 2 },
  alerts: { w: 2, h: 2 },
  dailyPrint: { w: 2, h: 3 },
  filament: { w: 4, h: 2, phone: { w: 2, h: 3 } },
  printer: { w: 6, h: 0.5, phone: { w: 2, h: 2 } },
} as const satisfies Record<string, CardSize>;
const CARD_IDS = Object.keys(CARD_SIZES) as (keyof typeof CARD_SIZES)[];
type CardId = keyof typeof CARD_SIZES;

export function Dashboard() {
  const { snapshot, socketOpen } = useSnapshot();
  const live = snapshot?.connected ? snapshot : null;

  // Printer info rarely changes, so it comes over REST once per connection; everything else is in the Snapshot.
  const info = useResource<PrinterInfo>("/printer", live ? "online" : null);
  const { order, setOrder, reset, isDefault } = useCardOrder(CARD_IDS);

  let banner: { title: string; detail: string } | null = null;
  if (!socketOpen) {
    banner = snapshot
      ? {
          title: "Lost connection to the backend",
          detail: "Reconnecting… The data below may be out of date.",
        }
      : { title: "Connecting to the backend", detail: `Trying ${API_BASE}…` };
  } else if (snapshot && !live) {
    banner = {
      title: "Printer offline",
      detail: "The backend is running but isn't connected to the printer.",
    };
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4 p-6">
      <header className="flex items-center justify-between">
        <h1 aria-label="Bambuzl3d">
          <Logo />
        </h1>
        <div className="flex items-center gap-2">
          {!isDefault && (
            <Button size="sm" variant="ghost" onClick={reset}>
              <RotateCcw /> Reset layout
            </Button>
          )}
          {!socketOpen ? (
            <ToneBadge tone="bad">Disconnected</ToneBadge>
          ) : live ? (
            <ToneBadge tone="good">Live</ToneBadge>
          ) : (
            <ToneBadge tone="warn">Printer offline</ToneBadge>
          )}
        </div>
      </header>

      {banner && (
        <Alert variant="destructive">
          <WifiOff />
          <AlertTitle>{banner.title}</AlertTitle>
          <AlertDescription>{banner.detail}</AlertDescription>
        </Alert>
      )}

      {live && (
        <main
          className={cn(
            "dash-board transition-opacity",
            !socketOpen && "opacity-50",
          )}
        >
          <SortableGrid
            className="dash-grid"
            onReorder={setOrder}
            items={order.map((id): GridItem<CardId> => ({
              id,
              size: CARD_SIZES[id],
              node: renderCard(id, live, info),
            }))}
          />
        </main>
      )}
    </div>
  );
}

type LiveSnapshot = Extract<Snapshot, { connected: true }>;

function renderCard(id: CardId, live: LiveSnapshot, info: PrinterInfo | null) {
  switch (id) {
    case "camera":
      return <CameraCard light={live.light} timelapse={live.timelapse} />;
    case "job":
      return <JobCard status={live.status} job={live.job} />;
    case "temperatures":
      return (
        <TemperaturesCard
          temps={live.temperatures}
          printState={live.status.state}
        />
      );
    case "fans":
      return (
        <FansCard
          fans={live.fans}
          printState={live.status.state}
          cooldown={live.cooldown}
        />
      );
    case "alerts":
      return <AlertsCard alerts={live.alerts} />;
    case "filament":
      return (
        <FilamentCard filament={live.filament} printState={live.status.state} />
      );
    case "dailyPrint":
      return <DailyPrintCard />;
    case "printer":
      return <PrinterCard info={info} />;
  }
}
