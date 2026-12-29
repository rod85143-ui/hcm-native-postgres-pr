"use client"

/**
 * Client-side helpers that POST approval decisions to the API routes.
 * Shared by the dashboard approvals inbox, the attendance module, and the
 * leave page. In demo mode callers mutate local state instead.
 */

export type Decision = "approved" | "rejected"

export async function postDecision(
  kind: "leave" | "attendance",
  id: string,
  decision: Decision,
): Promise<string> {
  const url =
    kind === "leave"
      ? "/api/leave-requests/decide"
      : "/api/attendance-approvals/decide"
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, decision }),
  })
  const body = (await res.json()) as { error?: string; message?: string }
  if (!res.ok) {
    throw new Error(body.error ?? "The decision could not be recorded.")
  }
  return body.message ?? "Decision recorded."
}

export async function submitLeaveRequest(params: {
  leave_type_id: string
  start_date: string
  end_date: string
  reason?: string
}): Promise<{ request_id: string; message: string }> {
  const res = await fetch("/api/leave-requests", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  })
  const body = (await res.json()) as { error?: string; request_id?: string; message?: string }
  if (!res.ok) {
    throw new Error(body.error ?? "The leave request could not be submitted.")
  }
  return { request_id: body.request_id!, message: body.message ?? "Leave request submitted." }
}

export async function cancelLeaveRequest(id: string): Promise<{ message: string }> {
  const res = await fetch("/api/leave-requests/cancel", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  })
  const body = (await res.json()) as { error?: string; message?: string }
  if (!res.ok) {
    throw new Error(body.error ?? "The leave request could not be cancelled.")
  }
  return { message: body.message ?? "Leave request cancelled." }
}
