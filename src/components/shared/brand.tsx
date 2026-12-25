import Link from "next/link";
import { cn } from "@/lib/utils";

export function LogoMark({ size = 38, inverted = false, className }: { size?: number; inverted?: boolean; className?: string }) {
  const bg = inverted ? "#E4F05A" : "#0E3B2E";
  const fg = inverted ? "#0E3B2E" : "#E4F05A";
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden className={className}>
      <rect width="48" height="48" rx="12" fill={bg} />
      <path d="M34 24A10 10 0 1 1 30.4 16.3" fill="none" stroke={fg} strokeWidth="5" strokeLinecap="round" />
      <circle cx="34" cy="17.5" r="3" fill={fg} />
    </svg>
  );
}

export function Logo({ href = "/", size = 38, tone = "light", suffix, className }: { href?: string; size?: number; tone?: "light" | "dark"; suffix?: string; className?: string }) {
  return (
    <Link href={href} className={cn("inline-flex items-center gap-2.5", className)} aria-label={suffix ? `Rota ${suffix}` : "Rota home"}>
      <LogoMark size={size} inverted={tone === "dark"} />
      <span className={cn("wordmark", tone === "dark" ? "text-chalk" : "text-racing")} style={{ fontSize: size * 0.84 }}>
        rota{suffix ? <span className="ml-1.5 font-sans text-[0.5em] font-semibold tracking-normal text-zest">{suffix}</span> : null}
      </span>
    </Link>
  );
}

const BIN_COLOURS = {
  green: ["#1F5E49", "#2F6B4F"], black: ["#2d3b36", "#3d4a45"], blue: ["#3a6b8c", "#4a7fa3"],
} as const;

export function Bin({ colour = "green", height = 270, label, tick = false }: { colour?: keyof typeof BIN_COLOURS; height?: number; label?: string; tick?: boolean }) {
  const [lid, body] = BIN_COLOURS[colour];
  return (
    <svg width={(height * 150) / 270} height={height} viewBox="0 0 150 270" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <rect x="10" y="20" width="130" height="30" rx="8" fill={lid} />
      <path d="M18 50h114l-10 210H28z" fill={body} />
      {tick ? <rect x="50" y="90" width="50" height="50" rx="8" fill="#E4F05A" /> : null}
      <circle cx="45" cy="258" r="12" fill="#14201B" />
      <circle cx="105" cy="258" r="12" fill="#14201B" />
    </svg>
  );
}
