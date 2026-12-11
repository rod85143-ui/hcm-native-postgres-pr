import type { LucideIcon } from "lucide-react"
import { Minus, TrendingDown, TrendingUp } from "lucide-react"
import { cn } from "@/lib/cn"

/** Dashboard / summary stat card with optional trend delta pill. */
export default function StatCard({
  label,
  value,
  icon: Icon,
  tone = "slate",
  delta,
}: {
  label: string
  value: number | string
  icon: LucideIcon
  tone?: "slate" | "indigo" | "emerald" | "amber" | "rose"
  delta?: { text: string; direction: "up" | "down" | "flat" }
}) {
  const tones = {
    slate: "bg-slate-100 text-slate-600",
    indigo: "bg-indigo-100 text-indigo-700",
    emerald: "bg-emerald-100 text-emerald-700",
    amber: "bg-amber-100 text-amber-700",
    rose: "bg-rose-100 text-rose-700",
  } as const

  const deltaStyles = {
    up: "bg-emerald-50 text-emerald-700 ring-emerald-200",
    down: "bg-rose-50 text-rose-700 ring-rose-200",
    flat: "bg-slate-50 text-slate-500 ring-slate-200",
  } as const

  const DeltaIcon = delta?.direction === "up" ? TrendingUp : delta?.direction === "down" ? TrendingDown : Minus

  return (
    <div className="rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-border">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-medium uppercase tracking-wide text-muted">
          {label}
        </p>
        <span
          className={`inline-flex h-8 w-8 items-center justify-center rounded-lg ${tones[tone]}`}
          aria-hidden="true"
        >
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-baseline gap-2">
        <p className="text-3xl font-semibold tracking-tight text-foreground">
          {value}
        </p>
        {delta && (
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset",
              deltaStyles[delta.direction],
            )}
          >
            <DeltaIcon className="h-3 w-3" aria-hidden="true" />
            {delta.text}
          </span>
        )}
      </div>
    </div>
  )
}
