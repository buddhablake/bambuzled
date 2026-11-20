"use client";

import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import type { Tone } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useDragHandle } from "./SortableGrid";

/**
 * A dashboard card: icon + title, optional header action (badge, count…), content stacked below.
 * `strip`: for half-unit-tall cards. When the card is wide, the title sits to the left of the
 * content on one line; when narrow (e.g. on phones), it falls back to the normal stacked layout.
 */
export function DashCard({
  title,
  icon: Icon,
  action,
  strip = false,
  className,
  children,
}: {
  title: ReactNode;
  icon: LucideIcon;
  action?: ReactNode;
  strip?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const handle = useDragHandle();
  return (
    <Card
      className={cn(
        strip &&
          "@2xl/cell:flex-row @2xl/cell:items-center @2xl/cell:gap-0 @2xl/cell:py-3",
        className,
      )}
    >
      <CardHeader
        className={cn(
          strip &&
            "@2xl/cell:shrink-0 @2xl/cell:pr-0 @2xl/cell:[container-type:normal]",
        )}
      >
        <CardTitle className="flex items-center gap-2">
          {handle}
          <Icon className="size-4 text-muted-foreground" />
          {title}
        </CardTitle>
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent
        className={cn(
          "@container flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto",
          strip && "@2xl/cell:pl-8",
        )}
      >
        {children}
      </CardContent>
    </Card>
  );
}

/** Label on the left, value on the right. */
export function Row({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium tabular-nums">{children}</span>
    </div>
  );
}

const BADGE_TONES: Record<Tone, string> = {
  neutral: "bg-secondary text-secondary-foreground",
  active: "bg-sky-400/15 text-sky-300",
  info: "bg-sky-400/15 text-sky-300",
  good: "bg-primary/15 text-primary",
  warn: "bg-amber-400/15 text-amber-300",
  bad: "bg-destructive/10 text-destructive",
};

export function ToneBadge({
  tone,
  children,
}: {
  tone: Tone;
  children: ReactNode;
}) {
  return <Badge className={BADGE_TONES[tone]}>{children}</Badge>;
}

const METER_TONES: Partial<Record<Tone, string>> = {
  good: "[&_[data-slot=progress-indicator]]:bg-primary",
  info: "[&_[data-slot=progress-indicator]]:bg-primary/70",
  bad: "[&_[data-slot=progress-indicator]]:bg-destructive",
};

/** A progress bar for any 0–100 reading. Unknown values render empty. */
export function Meter({
  percent,
  tone = "good",
  className,
}: {
  percent: number | null | undefined;
  tone?: Tone;
  className?: string;
}) {
  return (
    <Progress
      value={percent ?? 0}
      className={cn(METER_TONES[tone], className)}
    />
  );
}
