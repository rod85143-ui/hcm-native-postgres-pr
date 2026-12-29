import { cn } from "@/lib/cn"

const sizeStyles = {
  sm: "h-7 w-7 text-[11px]",
  md: "h-9 w-9 text-xs",
  lg: "h-12 w-12 text-sm",
  xl: "h-20 w-20 text-2xl",
} as const

export type AvatarSize = keyof typeof sizeStyles

/** Builds up-to-two-letter initials from a full name ("Noor Hassan Shah" -> "NS"). */
export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("")
}

export function Avatar({
  name,
  size = "md",
  className,
}: {
  name: string
  size?: AvatarSize
  className?: string
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center rounded-full bg-indigo-100 font-semibold text-indigo-700 ring-1 ring-indigo-200/60",
        sizeStyles[size],
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  )
}
