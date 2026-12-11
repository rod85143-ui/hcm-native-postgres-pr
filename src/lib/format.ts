/** Shared display formatting helpers (en-US, demo-friendly). */

/** "2026-06-15" / ISO timestamp -> "Jun 15, 2026" */
export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(iso))
}

/** "2026-11-16" -> "Nov 16 - 18, 2026" (same month) or full range otherwise. */
export function formatDateRange(startIso: string, endIso: string): string {
  const start = new Date(startIso)
  const end = new Date(endIso)
  const sameYear = start.getUTCFullYear() === end.getUTCFullYear()
  const sameMonth =
    sameYear && start.getUTCMonth() === end.getUTCMonth()

  if (sameMonth) {
    const month = new Intl.DateTimeFormat("en-US", {
      month: "short",
      timeZone: "UTC",
    }).format(start)
    const day = new Intl.DateTimeFormat("en-US", {
      day: "numeric",
      timeZone: "UTC",
    }).format(end)
    const year = new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      timeZone: "UTC",
    }).format(start)
    return `${month} ${start.getUTCDate()} - ${day}, ${year}`
  }
  return `${formatDate(startIso)} - ${formatDate(endIso)}`
}

/** 284512 -> "284 KB"; 12845056 -> "12.8 MB" */
export function formatFileSize(bytes: number): string {
  if (bytes >= 1_000_000) {
    return `${(bytes / 1_000_000).toFixed(1)} MB`
  }
  return `${Math.round(bytes / 1_000)} KB`
}
