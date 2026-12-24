/**
 * HCM-T13: Email Approval Notification Flows using Resend.
 *
 * Notification engine that sends transactional emails for leave request
 * lifecycle events. Uses the Resend REST API directly (no npm dependency)
 * with an outbox pattern for idempotency and exponential backoff retries.
 *
 * Security rules:
 * - RESENT_API_KEY is read only from server-side code (process.env)
 * - Never exposed to the browser via NEXT_PUBLIC_ variables
 * - All privileged operations use the service-role Supabase client
 * - Email content never includes sensitive employee data (national IDs,
 *   salary, IBANs, private documents, authentication tokens)
 */

import { getServiceSupabaseClient } from "@/lib/supabase/server"
import { createNotification } from "@/lib/notifications-inbox"
import {
  renderLeaveRequestSubmitted,
  renderLeaveRequestApproved,
  renderLeaveRequestRejected,
  renderHrEscalation,
  renderNotificationFailed,
} from "@/lib/notifications/templates"

export {
  renderLeaveRequestSubmitted,
  renderLeaveRequestApproved,
  renderLeaveRequestRejected,
  renderHrEscalation,
  renderNotificationFailed,
}

// ---------------------------------------------------------------------------
// Environment configuration
// ---------------------------------------------------------------------------

// Resend API is disabled — in-app messaging is used instead.
// These constants are retained for reference if email is ever re-enabled.
// const RESEND_API_KEY = process.env.RESEND_API_KEY
// const RESEND_API_URL = "https://api.resend.com/emails"
// const FROM_EMAIL = process.env.FROM_EMAIL

// Dashboard base URL for environment-specific links.
// Staging: https://staging.hcm.premiumbposolutions.com
// Production: https://hcm.premiumbposolutions.com
const DASHBOARD_BASE_URL =
  process.env.NEXT_PUBLIC_APP_URL ||
  (process.env.NODE_ENV === "development"
    ? "http://localhost:3000"
    : "https://staging.hcm.premiumbposolutions.com")

export interface NotificationContext {
  employeeName: string
  employeeEmail: string
  leaveType: string
  leaveTypeName: string
  startDate: string
  endDate: string
  daysRequested: number
  reason?: string
  decidedBy?: string
  decidedAt?: string
  availableDays?: number
  dashboardUrl: string
}

export interface NotificationResult {
  ok: boolean
  messageId?: string
  error?: string
  isPermanent?: boolean
  retryAfter?: number
}

/**
 * Send an email via the Resend REST API.
 *
 * DISABLED: Email delivery has been replaced by in-app messaging
 * (see src/lib/notifications-inbox.ts and the `notifications` table).
 * This function is retained as a no-op so existing call sites do not break.
 * Returns a synthetic success result.
 */
async function sendResendEmail(): Promise<NotificationResult> {
  // Email delivery disabled — in-app messaging is used instead.
  return { ok: true, messageId: "in-app-disabled" }
}

/**
 * Record a notification event in the outbox with idempotency.
 * Uses INSERT ... ON CONFLICT DO NOTHING on the unique
 * (event_type, source_event_id) constraint.
 * Returns the notification_log id if inserted, or null if already exists.
 */
async function recordNotificationEvent(params: {
  eventType: string
  sourceEventId: string
  sourceEventTable: string
  recipientEmail: string
  recipientRole: string
  templateType: string
}): Promise<string | null> {
  const supabase = getServiceSupabaseClient()
  if (!supabase) {
    throw new Error("Supabase service client is not configured")
  }

  const { data, error } = await (supabase as any)
    .from("notification_log")
    .insert({
      event_type: params.eventType,
      source_event_id: params.sourceEventId,
      source_event_table: params.sourceEventTable,
      recipient_email: params.recipientEmail,
      recipient_role: params.recipientRole,
      template_type: params.templateType,
      status: "pending",
    })
    .select("id")
    .maybeSingle()

  if (error) {
    // Unique constraint violation (23505) means duplicate - not an error
    if (error.code === "23505") return null
    throw error
  }

  return data?.[0]?.id ?? null
}

/**
 * Update notification log status after a delivery attempt.
 */
async function updateNotificationStatus(params: {
  notificationLogId: string
  status: "sent" | "failed" | "dead_letter"
  errorMessage?: string
  errorCode?: string
  retryCount?: number
  nextRetryAt?: string | null
  clearClaim?: boolean
}): Promise<void> {
  const supabase = getServiceSupabaseClient()
  if (!supabase) return

  const updates: Record<string, unknown> = {
    status: params.status,
    updated_at: new Date().toISOString(),
  }

  if (params.status === "sent") {
    updates.sent_at = new Date().toISOString()
  }
  if (params.errorMessage) updates.error_message = params.errorMessage
  if (params.errorCode) updates.error_code = params.errorCode
  if (params.retryCount !== undefined) updates.retry_count = params.retryCount
  if (params.nextRetryAt !== undefined) updates.next_retry_at = params.nextRetryAt
  // When entering dead_letter, clear next_retry_at (no more retries)
  if (params.status === "dead_letter") updates.next_retry_at = null
  // Clear claimed_at when processing completes so the row can be claimed again
  if (params.clearClaim) updates.claimed_at = null

  await (supabase as any)
    .from("notification_log")
    .update(updates)
    .eq("id", params.notificationLogId)
}

/**
 * Record delivery status from Resend webhooks.
 * Idempotent via unique constraint on notification_log_id.
 */
async function recordDelivery(params: {
  notificationLogId: string
  resendMessageId: string
  recipientEmail: string
  templateType: string
  status:
    | "sent"
    | "delivered"
    | "bounced"
    | "delayed"
    | "complained"
    | "rejected"
  errorMessage?: string
}): Promise<void> {
  const supabase = getServiceSupabaseClient()
  if (!supabase) return

  const { error } = await (supabase as any)
    .from("notification_delivery")
    .insert({
      notification_log_id: params.notificationLogId,
      resend_message_id: params.resendMessageId,
      recipient_email: params.recipientEmail,
      template_type: params.templateType,
      status: params.status,
      sent_at: new Date().toISOString(),
      ...(params.status === "delivered"
        ? { delivered_at: new Date().toISOString() }
        : {}),
      ...(params.errorMessage ? { error_message: params.errorMessage } : {}),
    })

  if (error && error.code !== "23505") {
    // Duplicate delivery record (23505) is idempotent - ignore
    throw error
  }
}

/**
 * Get pending notifications that need processing or retry.
 * Only returns rows where retry_count < max_retries and next_retry_at <= now.
 */
async function getPendingNotifications(): Promise<Array<{
  id: string
  event_type: string
  source_event_id: string
  source_event_table: string
  recipient_email: string
  recipient_role: string
  template_type: string
  retry_count: number
  max_retries: number
  next_retry_at?: string | null
  error_message?: string
}>> {
  const supabase = getServiceSupabaseClient()
  if (!supabase) return []

  const now = new Date().toISOString()
  const { data, error } = await (supabase as any)
    .from("notification_log")
    .select("*")
    .eq("status", "pending")
    .lte("next_retry_at", now)
    .order("created_at", { ascending: true })
    .limit(100)

  if (error) return []

  return (data ?? []).map((row: any) => ({
    id: row.id,
    event_type: row.event_type,
    source_event_id: row.source_event_id,
    source_event_table: row.source_event_table,
    recipient_email: row.recipient_email,
    recipient_role: row.recipient_role,
    template_type: row.template_type,
    retry_count: row.retry_count,
    max_retries: row.max_retries,
    next_retry_at: row.next_retry_at,
    error_message: row.error_message,
  }))
}

/**
 * Get notifications that have failed and need retry (exponential backoff).
 * A notification is eligible for retry if:
 *   - status = 'failed'
 *   - retry_count < max_retries
 *   - next_retry_at <= now (backoff interval has elapsed)
 *
 * The invalid server-side filter `.lt("retry_count", (r) => r.max_retries)`
 * (a JavaScript function passed as a Supabase filter value) has been removed;
 * retry_count < max_retries is enforced both in the DB query (via
 * next_retry_at, which is only set when retry_count < max_retries) and
 * client-side in processPendingNotifications.
 */
async function getFailedNotificationsForRetry(): Promise<Array<{
  id: string
  event_type: string
  source_event_id: string
  source_event_table: string
  recipient_email: string
  recipient_role: string
  template_type: string
  retry_count: number
  max_retries: number
  next_retry_at?: string | null
  error_message?: string
  updated_at: string
}>> {
  const supabase = getServiceSupabaseClient()
  if (!supabase) return []

  const now = new Date().toISOString()
  const { data, error } = await (supabase as any)
    .from("notification_log")
    .select("*")
    .eq("status", "failed")
    .lte("next_retry_at", now)
    .order("updated_at", { ascending: true })
    .limit(100)

  if (error) return []

  const result: Array<{
    id: string
    event_type: string
    source_event_id: string
    source_event_table: string
    recipient_email: string
    recipient_role: string
    template_type: string
    retry_count: number
    max_retries: number
    next_retry_at?: string | null
    error_message?: string
    updated_at: string
  }> = []

  for (const row of data ?? []) {
    const retryCount = row.retry_count || 0
    // Client-side guard: only include rows that haven't exhausted retries.
    if (retryCount >= (row.max_retries || 5)) continue

    result.push({
      id: row.id,
      event_type: row.event_type,
      source_event_id: row.source_event_id,
      source_event_table: row.source_event_table,
      recipient_email: row.recipient_email,
      recipient_role: row.recipient_role,
      template_type: row.template_type,
      retry_count: retryCount,
      max_retries: row.max_retries,
      next_retry_at: row.next_retry_at,
      error_message: row.error_message,
      updated_at: row.updated_at,
    })
  }

  return result
}

/**
 * Main entry point: send a notification email with idempotency.
 *
 * The INSERT ... ON CONFLICT DO NOTHING on notification_log guarantees
 * that the same (event_type, source_event_id) pair can only generate one
 * notification row. If the event was already processed, we return ok:true
 * with messageId "duplicate-suppressed" without sending again.
 */
export async function sendNotification(params: {
  eventType: string
  sourceEventId: string
  sourceEventTable?: string
  recipientEmail: string
  recipientRole: string
  templateType: string
  context: NotificationContext
}): Promise<NotificationResult> {
  // Record the event (idempotent - returns null if already processed)
  const logId = await recordNotificationEvent({
    eventType: params.eventType,
    sourceEventId: params.sourceEventId,
    sourceEventTable: params.sourceEventTable ?? "leave_requests",
    recipientEmail: params.recipientEmail,
    recipientRole: params.recipientRole,
    templateType: params.templateType,
  })

  if (!logId) {
    // Already processed - idempotent skip
    return { ok: true, messageId: "duplicate-suppressed" }
  }

  // Render the email template
  let subject: string
  let html: string
  try {
    ;({ subject, html } = renderTemplate(params.templateType, params.context))
  } catch (err) {
    await updateNotificationStatus({
      notificationLogId: logId,
      status: "failed",
      errorMessage:
        err instanceof Error ? err.message : String(err),
      errorCode: "template_error",
      retryCount: 0,
      nextRetryAt: null,
    })
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      isPermanent: true,
    }
  }

  // Send via Resend (disabled — in-app messaging is used instead)
  const result = await sendResendEmail()

  // --- Also create an in-app notification for the recipient ----------------
  // Look up the employeeId from the recipient email, then create the
  // in-app notification. Best-effort: failure here does not fail the call.
  void (async () => {
    try {
      const supabase = getServiceSupabaseClient()
      if (!supabase) return

      const { data: employee } = await (supabase as any)
        .from("employees")
        .select("id")
        .eq("work_email", params.recipientEmail)
        .maybeSingle()

      if (!employee?.id) return

      // Map template type to in-app category/event type
      let category: string
      let eventType: string
      switch (params.templateType) {
        case "leave_request_submitted":
          category = "leave_approval"
          eventType = "leave_request_submitted"
          break
        case "leave_request_approved":
          category = "leave_approval"
          eventType = "leave_request_approved"
          break
        case "leave_request_rejected":
          category = "leave_rejection"
          eventType = "leave_request_rejected"
          break
        case "hr_escalation":
          category = "hr_escalation"
          eventType = "hr_escalation"
          break
        case "notification_failed":
          category = "system_alert"
          eventType = "system_alert"
          break
        default:
          category = "system_alert"
          eventType = "system_alert"
          break
      }

      await createNotification({
        employeeId: employee.id,
        title: subject,
        message: params.context.reason || params.context.employeeName || "Notification",
        category,
        eventType,
        sourceRecordId: params.sourceEventId,
        sourceTable: params.sourceEventTable,
        destinationRoute: params.context.dashboardUrl,
        dedupKey: `${params.templateType}:${params.sourceEventId}:${employee.id}`,
      })
    } catch {
      // In-app notification creation failure must not fail the email send.
    }
  })()

  if (result.ok) {
    await updateNotificationStatus({
      notificationLogId: logId,
      status: "sent",
    })
    await recordDelivery({
      notificationLogId: logId,
      resendMessageId: result.messageId!,
      recipientEmail: params.recipientEmail,
      templateType: params.templateType,
      status: "sent",
    })
    return { ok: true, messageId: result.messageId }
  }

  // Determine if this is a permanent or temporary failure
  const isPermanent = result.isPermanent ?? false
  const retryCount = 1

  if (isPermanent) {
    await updateNotificationStatus({
      notificationLogId: logId,
      status: "failed",
      errorMessage: result.error,
      errorCode: "permanent_failure",
      retryCount,
      nextRetryAt: null,
    })
    return { ok: false, error: result.error }
  }

  // Temporary failure - will be retried by the retry processor
  await updateNotificationStatus({
    notificationLogId: logId,
    status: "failed",
    errorMessage: result.error,
    retryCount,
    nextRetryAt: computeNextRetryAt(retryCount),
  })
  return { ok: false, error: result.error, retryAfter: result.retryAfter }
}

/**
 * Compute the next retry timestamp for a given retry count.
 * Schedule: immediate (0s), 30s, 2min, 10min, 30min.
 */
function computeNextRetryAt(retryCount: number): string {
  const backoffSeconds = [0, 30, 120, 600, 1800][retryCount] ?? 1800
  return new Date(Date.now() + backoffSeconds * 1000).toISOString()
}

/**
 * Process pending notifications with retry logic (exponential backoff).
 * Called by the retry processor or cron job.
 *
 * Concurrency safety: each row is atomically claimed using
 * UPDATE ... WHERE claimed_at IS NULL ... RETURNING *, so multiple
 * workers (or overlapping cron invocations) cannot process the same
 * notification row simultaneously.
 *
 * Retry schedule: immediate, 30s, 2min, 10min, 30min (max 5 attempts).
 * After max retries, the notification enters dead_letter state.
 */
export async function processPendingNotifications(): Promise<{
  processed: number
  sent: number
  failed: number
  deadLetter: number
}> {
  const supabase = getServiceSupabaseClient()
  if (!supabase) {
    return { processed: 0, sent: 0, failed: 0, deadLetter: 0 }
  }

  const notifications = await getPendingNotifications()
  const retries = await getFailedNotificationsForRetry()
  const all = [...notifications, ...retries]

  let sent = 0
  let failed = 0
  let deadLetter = 0
  let processed = 0

  for (const n of all) {
    processed++

    // Atomic claim: only one worker can claim a row.
    // UPDATE ... WHERE claimed_at IS NULL ensures mutual exclusion.
    // Stale claims (>10 min old) are reclaimable for crash recovery.
    const staleThreshold = new Date(
      Date.now() - 10 * 60 * 1000
    ).toISOString()

    const { data: claimed, error: claimError } = await (supabase as any)
      .from("notification_log")
      .update({
        claimed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", n.id)
      .or(
        `claimed_at.is.null,claimed_at.lt.${staleThreshold}`
      )
      .in("status", ["pending", "failed"])
      .lte("next_retry_at", new Date().toISOString())
      .select("id, status, retry_count, max_retries")
      .maybeSingle()

    if (claimError || !claimed) {
      // Row was claimed by another worker or is no longer eligible.
      continue
    }

    // Check if we've exceeded max retries
    if (n.retry_count >= n.max_retries) {
      await updateNotificationStatus({
        notificationLogId: n.id,
        status: "dead_letter",
        errorMessage:
          n.error_message ||
          "Max retries exceeded without successful delivery",
        nextRetryAt: null,
        clearClaim: true,
      })
      deadLetter++
      continue
    }

    // Re-fetch context from the source to re-render the template
    let context: NotificationContext | null = null
    try {
      context = await buildNotificationContext(
        n.source_event_table,
        n.source_event_id,
        n.recipient_email,
        n.recipient_role,
        n.template_type
      )
    } catch {
      // If we can't build context, clear claim and skip
      await updateNotificationStatus({
        notificationLogId: n.id,
        status: "failed",
        nextRetryAt: computeNextRetryAt(n.retry_count + 1),
        clearClaim: true,
      })
      failed++
      continue
    }

    if (!context) {
      await updateNotificationStatus({
        notificationLogId: n.id,
        status: "failed",
        nextRetryAt: computeNextRetryAt(n.retry_count + 1),
        clearClaim: true,
      })
      failed++
      continue
    }

    const { subject, html } = renderTemplate(n.template_type, context)

    const result = await sendResendEmail()

    if (result.ok) {
      await updateNotificationStatus({
        notificationLogId: n.id,
        status: "sent",
        nextRetryAt: null,
        clearClaim: true,
      })
      await recordDelivery({
        notificationLogId: n.id,
        resendMessageId: result.messageId!,
        recipientEmail: n.recipient_email,
        templateType: n.template_type,
        status: "sent",
      })
      sent++
    } else {
      const nextRetryCount = n.retry_count + 1
      if (nextRetryCount >= n.max_retries) {
        await updateNotificationStatus({
          notificationLogId: n.id,
          status: "dead_letter",
          errorMessage: result.error,
          nextRetryAt: null,
          clearClaim: true,
        })
        deadLetter++
      } else {
        await updateNotificationStatus({
          notificationLogId: n.id,
          status: "failed",
          errorMessage: result.error,
          retryCount: nextRetryCount,
          nextRetryAt: computeNextRetryAt(nextRetryCount),
          clearClaim: true,
        })
        failed++
      }
    }
  }

  return { processed, sent, failed, deadLetter }
}

/**
 * Build a NotificationContext from the source event (leave request).
 * Fetches the leave request, employee, manager, and balance data from Supabase.
 */
async function buildNotificationContext(
  sourceTable: string,
  sourceEventId: string,
  recipientEmail: string,
  recipientRole: string,
  templateType: string
): Promise<NotificationContext | null> {
  if (sourceTable !== "leave_requests") return null

  const supabase = getServiceSupabaseClient()
  if (!supabase) return null

  const { data: request, error } = await (supabase as any)
    .from("leave_requests")
    .select(
      "*, leave_types(name, code), employees!employee_id(first_name, last_name, work_email)"
    )
    .eq("id", sourceEventId)
    .maybeSingle()

  if (error || !request) return null

  const leaveTypeName =
    (request as any).leave_types?.name || "Leave"
  const leaveTypeCode =
    (request as any).leave_types?.code || "UNKNOWN"
  const employeeName =
    `${(request as any).employees?.first_name ?? ""} ${(request as any).employees?.last_name ?? ""}`.trim() ||
    "Employee"
  const employeeEmail =
    (request as any).employees?.work_email || recipientEmail

  // Build dashboard URL (no sensitive data in URL - just the request ID)
  const dashboardUrl = `${DASHBOARD_BASE_URL}/leave`

  const context: NotificationContext = {
    employeeName,
    employeeEmail,
    leaveType: leaveTypeCode,
    leaveTypeName,
    startDate: request.start_date,
    endDate: request.end_date,
    daysRequested: Number(request.days_requested),
    reason: request.reason || undefined,
    dashboardUrl,
  }

  // For approval/rejection, add decision metadata
  if (
    templateType === "leave_request_approved" ||
    templateType === "leave_request_rejected"
  ) {
    context.decidedBy = (request as any).decided_by || undefined
    context.decidedAt = request.decided_at || undefined
  }

  // Fetch available balance for the employee/leave type/year
  const year = new Date(request.start_date).getFullYear()
  const { data: balance } = await (supabase as any)
    .from("leave_balances")
    .select("used_days, pending_days, entitled_days, carried_over_days")
    .eq("employee_id", request.employee_id)
    .eq("leave_type_id", request.leave_type_id)
    .eq("year", year)
    .maybeSingle()

  if (balance) {
    const entitled = Number(balance.entitled_days) + Number(balance.carried_over_days)
    const used = Number(balance.used_days)
    const pending = Number(balance.pending_days)
    context.availableDays = Math.max(0, entitled - used - pending)
  }

  return context
}

/**
 * Send a notification for a new leave request submission.
 * Called after submit_leave_request RPC succeeds.
 */
export async function notifyLeaveSubmitted(params: {
  requestId: string
  employeeName: string
  employeeEmail: string
  leaveType: string
  leaveTypeName: string
  startDate: string
  endDate: string
  daysRequested: number
  reason?: string
  managerEmail: string
  managerName?: string
}): Promise<NotificationResult> {
  const dashboardUrl = `${DASHBOARD_BASE_URL}/leave`
  return sendNotification({
    eventType: "leave_request_submitted",
    sourceEventId: params.requestId,
    sourceEventTable: "leave_requests",
    recipientEmail: params.managerEmail,
    recipientRole: "manager",
    templateType: "leave_request_submitted",
    context: {
      employeeName: params.employeeName,
      employeeEmail: params.employeeEmail,
      leaveType: params.leaveType,
      leaveTypeName: params.leaveTypeName,
      startDate: params.startDate,
      endDate: params.endDate,
      daysRequested: params.daysRequested,
      reason: params.reason,
      dashboardUrl,
    },
  })
}

/**
 * Send a notification for leave request approval.
 */
export async function notifyLeaveApproved(params: {
  requestId: string
  employeeName: string
  employeeEmail: string
  leaveType: string
  leaveTypeName: string
  startDate: string
  endDate: string
  daysRequested: number
  decidedBy?: string
  decidedAt?: string
  availableDays?: number
}): Promise<NotificationResult> {
  const dashboardUrl = `${DASHBOARD_BASE_URL}/leave`
  return sendNotification({
    eventType: "leave_request_approved",
    sourceEventId: params.requestId,
    sourceEventTable: "leave_requests",
    recipientEmail: params.employeeEmail,
    recipientRole: "employee",
    templateType: "leave_request_approved",
    context: {
      employeeName: params.employeeName,
      employeeEmail: params.employeeEmail,
      leaveType: params.leaveType,
      leaveTypeName: params.leaveTypeName,
      startDate: params.startDate,
      endDate: params.endDate,
      daysRequested: params.daysRequested,
      decidedBy: params.decidedBy,
      decidedAt: params.decidedAt,
      availableDays: params.availableDays,
      dashboardUrl,
    },
  })
}

/**
 * Send a notification for leave request rejection.
 */
export async function notifyLeaveRejected(params: {
  requestId: string
  employeeName: string
  employeeEmail: string
  leaveType: string
  leaveTypeName: string
  startDate: string
  endDate: string
  daysRequested: number
  reason?: string
  decidedBy?: string
  decidedAt?: string
  availableDays?: number
}): Promise<NotificationResult> {
  const dashboardUrl = `${DASHBOARD_BASE_URL}/leave`
  return sendNotification({
    eventType: "leave_request_rejected",
    sourceEventId: params.requestId,
    sourceEventTable: "leave_requests",
    recipientEmail: params.employeeEmail,
    recipientRole: "employee",
    templateType: "leave_request_rejected",
    context: {
      employeeName: params.employeeName,
      employeeEmail: params.employeeEmail,
      leaveType: params.leaveType,
      leaveTypeName: params.leaveTypeName,
      startDate: params.startDate,
      endDate: params.endDate,
      daysRequested: params.daysRequested,
      reason: params.reason,
      decidedBy: params.decidedBy,
      decidedAt: params.decidedAt,
      availableDays: params.availableDays,
      dashboardUrl,
    },
  })
}

/**
 * Send HR escalation notification.
 */
export async function notifyHrEscalation(params: {
  requestId: string
  employeeName: string
  employeeEmail: string
  leaveType: string
  leaveTypeName: string
  startDate: string
  endDate: string
  daysRequested: number
  reason?: string
  hrEmail: string
  daysExceedingThreshold: number
}): Promise<NotificationResult> {
  const dashboardUrl = `${DASHBOARD_BASE_URL}/leave`
  // Include the recipient email in the source event id so the idempotency
  // key is (event_type, request_id:recipient_email). Without this, every HR
  // admin escalation for the same request would share one idempotency row and
  // only the first HR admin in the loop would actually receive an email.
  return sendNotification({
    eventType: "hr_escalation",
    sourceEventId: `${params.requestId}:${params.hrEmail}`,
    sourceEventTable: "leave_requests",
    recipientEmail: params.hrEmail,
    recipientRole: "hr_admin",
    templateType: "hr_escalation",
    context: {
      employeeName: params.employeeName,
      employeeEmail: params.employeeEmail,
      leaveType: params.leaveType,
      leaveTypeName: params.leaveTypeName,
      startDate: params.startDate,
      endDate: params.endDate,
      daysRequested: params.daysRequested,
      reason: params.reason,
      dashboardUrl,
    },
  })
}

/**
 * Send notification delivery failure alert to operations.
 */
export async function notifyDeliveryFailure(params: {
  recipientEmail: string
  originalEventType: string
  sourceEventId: string
  errorMessage: string
  retryCount: number
  maxRetries: number
}): Promise<NotificationResult> {
  const dashboardUrl = `${DASHBOARD_BASE_URL}/leave`
  return sendNotification({
    eventType: "notification_failed",
    sourceEventId: params.sourceEventId,
    sourceEventTable: "leave_requests",
    recipientEmail: params.recipientEmail,
    recipientRole: "operations",
    templateType: "notification_failed",
    context: {
      employeeName: "HCM System",
      employeeEmail: params.recipientEmail,
      leaveType: "system",
      leaveTypeName: "System Notification",
      startDate: new Date().toISOString().slice(0, 10),
      endDate: new Date().toISOString().slice(0, 10),
      daysRequested: 0,
      reason: `Notification delivery failed for event: ${params.originalEventType} (source: ${params.sourceEventId}). Error: ${params.errorMessage}. Retries: ${params.retryCount}/${params.maxRetries}.`,
      dashboardUrl,
    },
  })
}

/**
 * Render a template by type name. Exported for testing.
 */
export function renderTemplate(
  templateType: string,
  context: NotificationContext
): { subject: string; html: string } {
  switch (templateType) {
    case "leave_request_submitted":
      return renderLeaveRequestSubmitted(context)
    case "leave_request_approved":
      return renderLeaveRequestApproved(context)
    case "leave_request_rejected":
      return renderLeaveRequestRejected(context)
    case "hr_escalation":
      return renderHrEscalation(context)
    case "notification_failed":
      return renderNotificationFailed(context)
    default:
      throw new Error(`Unknown template type: ${templateType}`)
  }
}
