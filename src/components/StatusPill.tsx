import { cn } from "@/lib/cn"

type PillStyle = { label: string; className: string }

/**
 * Soft pill with strong text. Covers employment statuses and leave request
 * statuses so every status in the app renders consistently.
 */
const pillStyles: Record<string, PillStyle> = {
  // Employment status
  active: { label: "Active", className: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  probation: { label: "Probation", className: "bg-sky-50 text-sky-700 ring-sky-200" },
  on_leave: { label: "On leave", className: "bg-amber-50 text-amber-700 ring-amber-200" },
  terminated: { label: "Terminated", className: "bg-rose-50 text-rose-700 ring-rose-200" },
  // Leave request status
  pending: { label: "Pending", className: "bg-amber-50 text-amber-700 ring-amber-200" },
  approved: { label: "Approved", className: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  rejected: { label: "Rejected", className: "bg-rose-50 text-rose-700 ring-rose-200" },
  cancelled: { label: "Cancelled", className: "bg-slate-100 text-slate-600 ring-slate-200" },
}

export function StatusPill({
  status,
  className,
}: {
  status: string
  className?: string
}) {
  const style = pillStyles[status] ?? {
    label: status.replace(/_/g, " "),
    className: "bg-slate-100 text-slate-600 ring-slate-200",
  }
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ring-1 ring-inset",
        style.className,
        className,
      )}
    >
      {style.label}
    </span>
  )
}
