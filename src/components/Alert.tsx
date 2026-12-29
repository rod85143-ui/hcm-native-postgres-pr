import { cn } from "@/lib/cn"
import { Info } from "lucide-react"

/** Consistent inline notice (demo-data / sign-in hints) used across pages. */
export default function Alert({
  tone = "amber",
  title,
  children,
}: {
  tone?: "amber" | "emerald" | "sky"
  title: string
  children: React.ReactNode
}) {
  const tones = {
    amber: "bg-amber-50 text-amber-800 ring-amber-200",
    emerald: "bg-emerald-50 text-emerald-800 ring-emerald-200",
    sky: "bg-sky-50 text-sky-800 ring-sky-200",
  }
  const icons = {
    amber: "text-amber-600",
    emerald: "text-emerald-600",
    sky: "text-sky-600",
  }
  return (
    <div
      role="note"
      className={cn(
        "flex items-start gap-3 rounded-2xl p-4 text-sm leading-relaxed ring-1 ring-inset",
        tones[tone],
      )}
    >
      <Info
        className={cn("mt-0.5 h-4 w-4 shrink-0", icons[tone])}
        aria-hidden="true"
      />
      <div>
        <p className="text-xs font-semibold">{title}</p>
        <div className="mt-1">{children}</div>
      </div>
    </div>
  )
}
