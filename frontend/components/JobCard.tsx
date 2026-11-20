import { ExternalLink, Printer } from "lucide-react";
import type { Job, Status } from "@/lib/api";
import { duration, PRINT_STATES, show } from "@/lib/format";
import { DashCard, Meter, Row, ToneBadge } from "./parts";
import { PrintControls } from "./PrintControls";

export function JobCard({ status, job }: { status: Status; job: Job | null }) {
  const [label, tone] = PRINT_STATES[status.state] ?? [status.state, "neutral"];
  return (
    <DashCard
      title="Job"
      icon={Printer}
      action={<ToneBadge tone={tone}>{label}</ToneBadge>}
    >
      <div className="flex shrink-0 items-start justify-between gap-2">
        <p className="line-clamp-2 text-base leading-snug font-semibold">
          {status.job_name || "No job"}
        </p>
        {/* Only MakerWorld/cloud prints have a design link; otherwise link to MakerWorld itself. */}
        <a
          className="mt-0.5 shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-primary"
          href={job?.makerworld_url ?? "https://makerworld.com"}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={
            job?.makerworld_url ? "View on MakerWorld" : "Visit MakerWorld"
          }
          title={
            job?.makerworld_url ? "View on MakerWorld" : "Visit MakerWorld"
          }
        >
          <ExternalLink className="size-4" />
        </a>
      </div>

      {/* Hero: progress and time left. */}
      <div className="flex shrink-0 items-end justify-between gap-3 pt-1">
        <p className="text-5xl leading-none font-semibold tracking-tight tabular-nums">
          {show(status.progress_percent)}
          <span className="text-2xl text-muted-foreground">%</span>
        </p>
        <div className="text-right">
          <p className="text-xs text-muted-foreground">Remaining</p>
          <p className="text-lg font-semibold tabular-nums">
            {duration(status.remaining_minutes)}
          </p>
        </div>
      </div>
      <Meter
        percent={status.progress_percent}
        tone={tone === "bad" ? "bad" : "good"}
        className="shrink-0 [&_[data-slot=progress-track]]:h-2"
      />

      <div className="flex shrink-0 items-baseline justify-between gap-3 text-sm">
        <span>
          <span className="text-muted-foreground">Layer </span>
          <span className="font-medium tabular-nums">
            {status.total_layers
              ? `${show(status.layer)} / ${status.total_layers}`
              : "—"}
          </span>
        </span>
        <span>
          <span className="text-muted-foreground">Plate </span>
          <span className="font-medium tabular-nums">{show(job?.plate)}</span>
        </span>
      </div>
      {!!status.error_code && <Row label="Error code">{status.error_code}</Row>}

      <div className="mt-auto shrink-0">
        <PrintControls status={status} />
      </div>
    </DashCard>
  );
}
