const INTERNAL_ORIGIN = "https://hcm.internal"

export function safeInternalPath(
  value: string | null | undefined,
  fallback = "/",
): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return fallback
  }

  try {
    const url = new URL(value, INTERNAL_ORIGIN)
    if (
      url.origin !== INTERNAL_ORIGIN ||
      url.pathname.startsWith("//") ||
      url.pathname === "/login" ||
      url.pathname.startsWith("/auth/") ||
      url.pathname === "/api" ||
      url.pathname.startsWith("/api/")
    ) {
      return fallback
    }

    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return fallback
  }
}
