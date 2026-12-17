"use client"

import { useEffect, useRef, useState } from "react"
import { usePathname, useSearchParams } from "next/navigation"

export default function LoadingIndicator() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [isLoading, setIsLoading] = useState(false)
  const isInitialMount = useRef(true)
  const timeoutRef = useRef<NodeJS.Timeout | undefined>(undefined)

  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false
      return
    }

    timeoutRef.current = setTimeout(() => setIsLoading(true), 80)

    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current)
    }
  }, [pathname, searchParams])

  useEffect(() => {
    if (!isInitialMount.current && isLoading) {
      const hideTimer = setTimeout(() => setIsLoading(false), 300)
      return () => clearTimeout(hideTimer)
    }
  }, [isLoading])

  if (!isLoading) return null

  return (
    <div
      className="fixed bottom-4 right-4 z-50 flex items-center gap-1.5 rounded-full bg-slate-900/90 px-3 py-1.5 text-xs font-medium text-white backdrop-blur"
      role="status"
      aria-live="polite"
    >
      <span className="h-3 w-3 animate-spin rounded-full border-1.5 border-white/30 border-t-white" />
      Loading
    </div>
  )
}