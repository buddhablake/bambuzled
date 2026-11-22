"use client";

import { useEffect, useEffectEvent, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Fan as FanIcon,
  Lock,
  LockOpen,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  setFan,
  type CooldownStatus,
  type FanName,
  type Fans,
} from "@/lib/api";
import { PRINTING_STATES, show } from "@/lib/format";
import { usePendingRequest } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { CooldownControl } from "./CooldownControl";
import { DashCard } from "./parts";

// Same labels as the printer's touchscreen.
const FANS: [FanName, string][] = [
  ["part", "Part"],
  ["chamber_left", "Chamber left"],
  ["chamber_right", "Chamber right"],
  ["exhaust", "Exhaust"],
];

const STEP = 10; // each ▲/▼ click moves the speed by this many percent
const SEND_DELAY_MS = 600; // quick clicks are batched into one request, sent after this pause
const CONFIRM_TOLERANCE = 2; // printer's reported % can land a point or two off the requested %
const CONFIRM_TIMEOUT_MS = 20000; // fans ramp over several seconds
const DEFAULT_ON_SPEED = 100; // what the switch turns on to until the fan has run at some other speed

// The printer reports a fan's new speed in one jump (no in-between readings), so the change is
// animated on a timer instead: the number counts steadily toward the new speed.

/** About 3s for one 10% step, up to 8s for 0→100%. */
const rampDuration = (from: number, to: number) =>
  Math.min(8000, 2500 + Math.abs(to - from) * 55);

type Ramp = { from: number; to: number; duration: number };

/**
 * Counting animation for one fan. `start(from, to)` counts linearly from `from` to `to`, then holds there
 * until the printer reports the new speed. If the request fails, it stops and the real reading shows again.
 */
function useRampAnimation(actual: number | null, target: number | null) {
  const [ramp, setRamp] = useState<Ramp | null>(null);
  const [value, setValue] = useState<number | null>(null);

  const status =
    ramp === null
      ? null
      : target !== null
        ? "pending"
        : actual !== null && Math.abs(actual - ramp.to) <= CONFIRM_TOLERANCE
          ? "arrived"
          : "failed";
  const getStatus = useEffectEvent(() => status);

  useEffect(() => {
    if (!ramp) return;
    let raf = 0;
    let shown: number | null = null;
    const startedAt = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / ramp.duration);
      const s = getStatus();
      // Done once the count has finished and the printer agrees, or as soon as the request fails.
      if (s === "failed" || (progress >= 1 && s === "arrived")) {
        setValue(null);
        setRamp(null);
        return;
      }
      const next = Math.round(ramp.from + (ramp.to - ramp.from) * progress);
      if (next !== shown) setValue((shown = next));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [ramp]);

  const start = (from: number, to: number) =>
    setRamp({ from, to, duration: rampDuration(from, to) });
  return { value, start };
}

/** Next multiple of STEP up or down, so an odd speed like 65% snaps to 70% / 60%. */
function stepFrom(value: number, direction: 1 | -1) {
  const next =
    direction > 0
      ? Math.floor(value / STEP) * STEP + STEP
      : Math.ceil(value / STEP) * STEP - STEP;
  return Math.min(100, Math.max(0, next));
}

/** Ring gauge with a spinning fan in the middle. The arc is the actual speed; the amber tick is where it's headed. */
function FanGauge({
  percent,
  heading,
}: {
  percent: number | null;
  heading: number | null;
}) {
  const size = 64;
  const stroke = 5;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const spinning = percent !== null && percent > 0;
  // 100% → one turn per 0.4s, near 0% → one turn per ~2s. Snapped to 10% steps: changing the duration
  // restarts the spin, so it shouldn't change on every frame while the number counts.
  const stepped = spinning ? Math.max(10, Math.round(percent / 10) * 10) : 0;
  const seconds = spinning ? 0.4 + (1 - stepped / 100) * 1.6 : 0;
  // Tick position: angle measured clockwise from 12 o'clock.
  const angle = heading !== null ? (heading / 100) * 2 * Math.PI : 0;

  return (
    <div className="relative size-11 shrink-0">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="size-full -rotate-90"
        aria-hidden
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          className="stroke-muted"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          className="stroke-primary transition-[stroke-dasharray] duration-700"
          strokeDasharray={`${circumference * ((percent ?? 0) / 100)} ${circumference}`}
        />
        {heading !== null && (
          <circle
            cx={size / 2 + r * Math.cos(angle)}
            cy={size / 2 + r * Math.sin(angle)}
            r={stroke / 2 + 1}
            className="fill-amber-300 transition-all duration-300"
          />
        )}
      </svg>
      <FanIcon
        aria-hidden
        className={cn(
          "absolute inset-0 m-auto size-4",
          spinning
            ? "text-primary motion-safe:animate-spin"
            : "text-muted-foreground",
        )}
        style={
          spinning ? { animationDuration: `${seconds.toFixed(2)}s` } : undefined
        }
      />
    </div>
  );
}

function FanTile({
  name,
  label,
  actual,
  locked,
  force,
  cooling,
}: {
  name: FanName;
  label: string;
  actual: number | null;
  locked: boolean;
  force: boolean; // override the backend's print guard
  cooling: boolean; // a chamber cooldown is driving this fan
}) {
  const [draft, setDraft] = useState<number | null>(null); // clicked-to speed, not sent yet
  const [lastOn, setLastOn] = useState(DEFAULT_ON_SPEED); // speed the switch restores when turning on
  const { target, error, run } = usePendingRequest<number>(
    actual,
    (a, t) => a !== null && Math.abs(a - t) <= CONFIRM_TOLERANCE,
    CONFIRM_TIMEOUT_MS,
  );
  const anim = useRampAnimation(actual, target);

  // Remember the running speed, but not while ramping toward our own request
  // (otherwise switching off would remember a mid-ramp-down speed).
  if (actual !== null && actual > 0 && target === null && actual !== lastOn)
    setLastOn(actual);

  const send = (speed: number) => {
    setDraft(null);
    if (speed === actual && target === null) return;
    if (speed > 0) setLastOn(speed);
    anim.start(anim.value ?? actual ?? 0, speed); // a new click mid-animation continues from where it is
    run(speed, () => setFan(name, speed, force));
  };

  // Send the batched ▲/▼ clicks once the user pauses.
  const sendDraft = useEffectEvent((speed: number) => send(speed));
  useEffect(() => {
    if (draft === null) return;
    const t = setTimeout(() => sendDraft(draft), SEND_DELAY_MS);
    return () => clearTimeout(t);
  }, [draft]);

  const disabled = locked || actual === null;
  const heading = draft ?? target; // where the fan is going, if anywhere
  const base = heading ?? actual ?? 0;
  const on = base > 0; // reflects the pending request so a double click doesn't undo itself

  // While animating, the number and ring follow the count; otherwise the printer's reading.
  const shown = anim.value ?? actual;

  return (
    <div className="flex min-h-0 flex-col gap-1.5 rounded-lg border bg-muted/30 p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs font-medium">{label}</span>
        <Switch
          size="sm"
          checked={on}
          onCheckedChange={() => send(on ? 0 : lastOn)}
          disabled={disabled}
          aria-label={`${label} fan`}
        />
      </div>

      <div className="flex min-h-0 flex-1 items-center gap-2">
        <FanGauge percent={shown} heading={heading} />
        <div className="min-w-0">
          <p className="text-2xl leading-none font-semibold tracking-tight tabular-nums">
            {show(shown, "%")}
          </p>
          <p className="mt-0.5 h-3.5 truncate text-[11px] leading-none text-muted-foreground tabular-nums">
            {error ? (
              <span className="text-destructive">Failed</span>
            ) : draft !== null ? (
              `Set ${draft}%…`
            ) : target !== null ? (
              `→ ${target}%`
            ) : cooling ? (
              <span className="text-sky-300">Cooldown</span>
            ) : (
              ""
            )}
          </p>
        </div>
      </div>

      <div className="flex gap-1.5">
        <Button
          variant="outline"
          size="xs"
          className="flex-1"
          aria-label={`Decrease ${label} fan speed`}
          title={error ?? undefined}
          disabled={disabled || base <= 0}
          onClick={() => setDraft(stepFrom(base, -1))}
        >
          <ChevronDown />
        </Button>
        <Button
          variant="outline"
          size="xs"
          className="flex-1"
          aria-label={`Increase ${label} fan speed`}
          disabled={disabled || base >= 100}
          onClick={() => setDraft(stepFrom(base, 1))}
        >
          <ChevronUp />
        </Button>
      </div>
    </div>
  );
}

export function FansCard({
  fans,
  printState,
  cooldown,
  className,
}: {
  fans: Fans;
  printState: string;
  cooldown: CooldownStatus | null;
  className?: string;
}) {
  const printing = PRINTING_STATES.includes(printState);
  const [unlocked, setUnlocked] = useState(false);
  // An unlock only lasts for the current print, so the next print always starts locked.
  if (!printing && unlocked) setUnlocked(false);
  const locked = printing && !unlocked;
  return (
    <DashCard
      title="Fans"
      icon={FanIcon}
      className={className}
      action={
        // Cooldown is for after a print; the backend refuses it (and cancels a running one) during a print.
        !printing ? (
          <CooldownControl cooldown={cooldown} />
        ) : (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="xs"
                  variant={unlocked ? "secondary" : "outline"}
                  className={cn(unlocked && "text-amber-300")}
                  onClick={() => setUnlocked(!unlocked)}
                />
              }
            >
              {unlocked ? <LockOpen /> : <Lock />}
              {unlocked ? "Unlocked" : "Locked"}
            </TooltipTrigger>
            {/* Override warning is unconfirmed on this printer (backend FRONTEND_HANDOFF.md); keep until observed either way. */}
            <TooltipContent
              side="bottom"
              className="max-w-64 flex-col items-start gap-1 text-left"
            >
              {unlocked ? (
                <>
                  <span className="font-medium">
                    Manual fan control is on for this print
                  </span>
                  <span>
                    The print file sets its own fan speeds, so a change may be
                    overridden at the next layer.
                  </span>
                </>
              ) : (
                <>
                  <span className="font-medium">
                    Fans are locked while printing
                  </span>
                  <span>
                    Click to unlock manual control for this print only.
                  </span>
                </>
              )}
            </TooltipContent>
          </Tooltip>
        )
      }
    >
      <div className="grid min-h-0 flex-1 auto-rows-fr grid-cols-2 gap-2">
        {FANS.map(([key, label]) => (
          <FanTile
            key={key}
            name={key}
            label={label}
            actual={fans[key] ?? null}
            locked={locked}
            force={printing && unlocked}
            cooling={
              cooldown !== null &&
              (key === "chamber_left" || key === "chamber_right")
            }
          />
        ))}
      </div>
    </DashCard>
  );
}
