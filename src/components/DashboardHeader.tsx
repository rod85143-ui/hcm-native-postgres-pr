"use client"

import { useEffect, useState } from "react"
import { Sparkles } from "lucide-react"

/**
 * Time-aware greeting for the dashboard. Computed after mount to avoid a
 * hydration mismatch between server and client clocks.
 */
export default function DashboardHeader({ userName }: { userName: string }) {
  const [greeting, setGreeting] = useState("Welcome back")
  const [today, setToday] = useState("")

  useEffect(() => {
    const h = new Date().getHours()
    setGreeting(
      h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening",
    )
    setToday(
      new Date().toLocaleDateString("en-GB", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
    )
  }, [])

  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-foreground">
          {greeting}, {userName}
        </h2>
        <p className="mt-1 text-sm text-muted">
          {today ? `${today} · ` : ""}Here is what is happening across your
          workforce today.
        </p>
      </div>
      <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700 ring-1 ring-inset ring-indigo-200">
        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
        Premium BPO HCM · Staging
      </span>
    </div>
  )
}
