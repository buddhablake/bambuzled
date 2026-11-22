import { useId } from "react";
import { cn } from "@/lib/utils";

/** The Bambuzl3d mark: the "3" from the name, built from rounded print layers. Same artwork as app/icon.svg. */
export function LogoMark({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 512 512" className={className} aria-hidden>
      <defs>
        <linearGradient
          id={`${id}-layers`}
          x1="0"
          y1="118"
          x2="0"
          y2="394"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#2ad673" />
          <stop offset="1" stopColor="#00a63e" />
        </linearGradient>
        <linearGradient id={`${id}-tile`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1c1f1d" />
          <stop offset="1" stopColor="#0b0c0b" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill={`url(#${id}-tile)`} />
      <rect
        x="1.5"
        y="1.5"
        width="509"
        height="509"
        rx="114.5"
        fill="none"
        stroke="#fff"
        strokeOpacity=".08"
        strokeWidth="3"
      />
      <g fill={`url(#${id}-layers)`}>
        <rect x="140" y="118" width="232" height="44" rx="22" />
        <rect x="300" y="176" width="72" height="44" rx="22" />
        <rect x="196" y="234" width="176" height="44" rx="22" />
        <rect x="300" y="292" width="72" height="44" rx="22" />
        <rect x="140" y="350" width="232" height="44" rx="22" />
      </g>
    </svg>
  );
}

/** Mark plus wordmark, with the "3" in the accent color. */
export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <LogoMark className="size-8" />
      <span className="text-2xl font-bold tracking-tight">
        Bambuzl<span className="text-primary">3</span>d
      </span>
    </span>
  );
}
