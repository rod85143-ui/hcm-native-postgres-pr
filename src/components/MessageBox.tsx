"use client"

import { useEffect, useState } from "react"
import { Bell, Mail } from "lucide-react"
import Link from "next/link"
import { cn } from "@/lib/cn"

type Notification = {
  id: string
  title: string
  message: string
  category: string
  event_type: string
  source_record_id: string | null
  source_table: string | null
  is_read: boolean
  read_at: string | null
  created_at: string
  destination_route: string | null
}

export default function MessageBox() {
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch(
          `/api/notifications/inbox?limit=10&offset=0`,
          { cache: "no-store" },
        )
        if (!res.ok) return
        const data = await res.json()
        const rawList = (data as { notifications?: unknown[] })?.notifications ?? []
        const list: Notification[] = rawList.map((n) => {
          const row = n as Record<string, unknown>
          return {
            id: String(row.id ?? ""),
            title: String(row.title ?? ""),
            message: String(row.message ?? ""),
            category: String(row.category ?? ""),
            event_type: String(row.event_type ?? ""),
            source_record_id: row.source_record_id ? String(row.source_record_id) : null,
            source_table: row.source_table ? String(row.source_table) : null,
            is_read: Boolean(row.is_read),
            read_at: row.read_at ? String(row.read_at) : null,
            created_at: String(row.created_at ?? ""),
            destination_route: row.destination_route ? String(row.destination_route) : null,
          }
        })
        if (!cancelled) {
          setNotifications(list)
          setUnreadCount((data as { unread_count?: number })?.unread_count ?? 0)
          setLoading(false)
        }
      } catch {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [])

  async function markAsRead(id: string) {
    try {
      await fetch(`/api/notifications/inbox/${id}/read`, {
        method: "POST",
      })
    } catch {
      // Ignore failures for read marking
    }
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, is_read: true, read_at: new Date().toISOString() } : n)),
    )
    setUnreadCount((prev) => Math.max(0, prev - 1))
  }

  function categoryLabel(cat: string): string {
    switch (cat) {
      case "leave_approval": return "Leave Approved"
      case "leave_rejection": return "Leave Rejected"
      case "leave_cancellation": return "Leave Cancelled"
      case "hr_escalation": return "HR Escalation"
      case "system_alert": return "System Alert"
      case "attendance_alert": return "Attendance Alert"
      default: return "Notification"
    }
  }

  function categoryColor(cat: string): string {
    switch (cat) {
      case "leave_approval": return "bg-emerald-50 text-emerald-700 ring-emerald-200"
      case "leave_rejection": return "bg-rose-50 text-rose-700 ring-rose-200"
      case "hr_escalation": return "bg-amber-50 text-amber-700 ring-amber-200"
      case "system_alert": return "bg-indigo-50 text-indigo-700 ring-indigo-200"
      case "attendance_alert": return "bg-sky-50 text-sky-700 ring-sky-200"
      default: return "bg-slate-50 text-slate-700 ring-slate-200"
    }
  }

  if (loading) {
    return (
      <button
        type="button"
        className="relative inline-flex items-center justify-center p-1.5 text-slate-400 hover:text-foreground"
        aria-label="Notifications"
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
      </button>
    )
  }

  return (
    <div className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="relative inline-flex items-center justify-center p-1.5 text-slate-400 hover:text-foreground focus:outline-none"
        aria-label="Notifications"
        aria-expanded={open}
        aria-haspopup="true"
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute top-1 right-1 inline-flex items-center justify-center min-h-[16px] min-w-[16px] rounded-full bg-rose-600 px-1.5 text-[10px] font-semibold text-white ring-1 ring-white ring-offset-1 ring-offset-white">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          className="absolute right-0 mt-2 w-80 rounded-lg border border-border bg-white p-2 shadow-lg ring-1 ring-black/5 z-40"
        >
          <div className="flex items-center justify-between px-3 py-2 text-sm font-semibold text-foreground border-b border-border">
            <span>Messages</span>
            <Link
              href="/notifications"
              className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800 underline underline-offset-4"
            >
              View all
            </Link>
          </div>
          <div className="max-h-[400px] overflow-y-auto py-1">
            {notifications.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-muted">
                No new messages.
              </div>
            ) : (
              notifications.map((n) => {
                const isUnread = !n.is_read
                return (
                  <button
                    key={n.id}
                    onClick={() => {
                      markAsRead(n.id)
                      if (n.destination_route) {
                        window.location.href = n.destination_route
                      }
                    }}
                    className={cn(
                      "flex flex-col gap-1.5 px-3 py-2.5 text-sm border-b border-border last:border-b-0",
                      isUnread ? "bg-indigo-50" : "hover:bg-slate-50",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={cn("inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium", categoryColor(n.category))}>
                        <Mail className="h-3 w-3" aria-hidden="true" />
                        {categoryLabel(n.category)}
                      </span>
                      {isUnread && (
                        <span className="inline-flex h-2 w-2 rounded-full bg-indigo-600" aria-hidden="true" />
                      )}
                    </div>
                    <span className="block font-medium text-foreground truncate">
                      {n.title}
                    </span>
                    <span className="block text-[11px] text-muted line-clamp-1">
                      {n.message}
                    </span>
                    <span className="block text-[10px] text-muted mt-0.5">
                      {new Date(n.created_at).toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}
    </div>
  )
}
