import type { Metadata } from "next"
import { getServerUser } from "@/lib/supabase/server"
import { getNotificationsForEmployee, getUnreadNotificationCount } from "@/lib/notifications-inbox"
import { isLocalDemoMode } from "@/lib/app-config"
import Alert from "@/components/Alert"
import { cn } from "@/lib/cn"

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

export const metadata: Metadata = {
  title: "Messages · Premium BPO HCM",
  description: "Your in-app notifications and messages.",
}

export default async function NotificationsPage() {
  const sessionUser = await getServerUser()

  if (isLocalDemoMode()) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold text-foreground">Messages</h1>
        <p className="text-sm text-muted">
          Manage your in-app notifications here.
        </p>
        <Alert tone="emerald" title="Demo mode">
          <p>
            Notifications are simulated in demo mode. Sign in with live
            Supabase credentials to see real messages.
          </p>
        </Alert>
      </div>
    )
  }

  if (!sessionUser?.email) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold text-foreground">Messages</h1>
        <Alert tone="amber" title="Authentication required">
          <p>Please sign in to view your messages.</p>
        </Alert>
      </div>
    )
  }

  const [unreadCount, notifications] = await Promise.all([
    getUnreadNotificationCount(),
    getNotificationsForEmployee({ limit: 100, offset: 0 }),
  ])

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Messages</h1>
          <p className="text-sm text-muted">
            All your in-app notifications and announcements.
          </p>
        </div>
        <div className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset ring-border bg-slate-50 text-slate-700">
          {unreadCount > 0 ? (
            <>
              <span className="relative inline-flex h-6 w-6 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-semibold text-white ring-1 ring-white ring-offset-1 ring-offset-slate-50">
                {unreadCount > 9 ? "9+" : unreadCount}
              </span>
              <span>unread</span>
            </>
          ) : (
            <>
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                <span className="h-3 w-3" aria-hidden="true" />
              </span>
              <span>All caught up</span>
            </>
          )}
        </div>
      </div>

      {notifications.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400">
            <span className="h-6 w-6" aria-hidden="true" />
          </span>
          <h3 className="mt-3 text-sm font-semibold text-foreground">No messages yet</h3>
          <p className="mt-1 text-sm text-muted">
            Your inbox is empty. New messages will appear here when leave
            requests are approved/rejected, HR sends announcements, or the
            system sends alerts.
          </p>
        </div>
      ) : (
        <div className="rounded-lg border border-border bg-white shadow-sm">
          <table className="w-full text-sm divide-y divide-border">
            <thead>
              <tr>
                <th className="h-12 px-4 text-left text-xs font-medium text-muted uppercase tracking-wider">Type</th>
                <th className="h-12 px-4 text-left text-xs font-medium text-muted uppercase tracking-wider">Message</th>
                <th className="h-12 px-4 text-left text-xs font-medium text-muted uppercase tracking-wider">Received</th>
                <th className="h-12 px-4 text-right text-xs font-medium text-muted uppercase tracking-wider">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {notifications.map((n) => {
                const isUnread = !n.is_read
                return (
                  <tr
                    key={n.id}
                    className={cn(
                      "group hover:bg-slate-50",
                      isUnread ? "bg-indigo-50/30" : "",
                    )}
                  >
                    <td className="px-4 py-3">
                      <span className={cn(
                        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset",
                        categoryColor(n.category),
                      )}>
                        <span className="h-2.5 w-2.5 rounded-full bg-current opacity-60" aria-hidden="true" />
                        {categoryLabel(n.category)}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <h4 className="font-medium text-foreground truncate sm:max-w-xs">
                        {n.title}
                      </h4>
                      <p className="mt-0.5 text-xs text-muted line-clamp-2">
                        {n.message}
                      </p>
                      {n.destination_route && (
                        <p className="mt-1.5 text-[11px] text-muted">
                          Click to open: <span className="text-indigo-600 font-medium">{n.destination_route}</span>
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">
                      {new Date(n.created_at).toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span className={cn(
                        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold",
                        isUnread
                          ? "bg-rose-100 text-rose-700 ring-1 ring-inset ring-rose-200"
                          : "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200",
                      )}>
                        {isUnread ? "Unread" : "Read"}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
