/**
 * HCM-T13: Email Templates for Leave Approval Notifications.
 *
 * All templates are professional, responsive HTML emails that follow
 * corporate styling conventions. No sensitive employee data (national IDs,
 * salary, IBANs, private documents, authentication tokens) is ever included
 * in email content or URLs.
 *
 * Template functions receive a NotificationContext and return { subject, html }.
 *
 * Security: all user-controlled values are HTML-escaped via escapeHtml() to
 * prevent XSS / markup injection in email bodies.
 */

import type { NotificationContext } from "@/lib/notifications"

// ---------------------------------------------------------------------------
// HTML escaping helper (XSS protection)
// ---------------------------------------------------------------------------

/**
 * Escape HTML-special characters so user-controlled values cannot inject
 * markup or script into email bodies.
 */
function escapeHtml(value: string | undefined | null): string {
  if (value === undefined || value === null) return ""
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;")
}

// ---------------------------------------------------------------------------
// Shared CSS for all email templates
// ---------------------------------------------------------------------------

const baseCss = `
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    line-height: 1.6;
    color: #1f2937;
    margin: 0;
    padding: 0;
    background-color: #f3f4f6;
  }
  .container {
    max-width: 600px;
    margin: 24px auto;
    background-color: #ffffff;
    border-radius: 8px;
    box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1);
    overflow: hidden;
  }
  .header {
    background-color: #1f2937;
    color: #ffffff;
    padding: 24px 32px;
    text-align: center;
  }
  .header h1 {
    margin: 0;
    font-size: 20px;
    font-weight: 600;
  }
  .content {
    padding: 32px;
  }
  .content h2 {
    margin-top: 0;
    font-size: 18px;
    font-weight: 600;
    color: #111827;
  }
  .content p {
    margin: 12px 0;
    font-size: 14px;
    color: #374151;
  }
  .detail-row {
    display: flex;
    margin: 8px 0;
    font-size: 14px;
  }
  .detail-label {
    font-weight: 600;
    color: #374151;
    min-width: 140px;
  }
  .detail-value {
    color: #1f2937;
  }
  .divider {
    border: 0;
    border-top: 1px solid #e5e7eb;
    margin: 24px 0;
  }
  .button {
    display: inline-block;
    background-color: #2563eb;
    color: #ffffff !important;
    text-decoration: none;
    padding: 12px 24px;
    border-radius: 6px;
    font-weight: 600;
    font-size: 14px;
  }
  .button:hover {
    background-color: #1d4ed8;
  }
  .footer {
    background-color: #f3f4f6;
    padding: 24px 32px;
    font-size: 12px;
    color: #6b7280;
    text-align: center;
  }
  .footer a {
    color: #2563eb;
    text-decoration: none;
  }
  .alert-box {
    background-color: #fef3c7;
    border: 1px solid #f59e0b;
    border-radius: 6px;
    padding: 16px;
    margin: 16px 0;
  }
  .alert-box h3 {
    margin: 0 0 8px 0;
    font-size: 14px;
    color: #92400e;
    font-weight: 600;
  }
  .alert-box p {
    margin: 0;
    font-size: 14px;
    color: #92400e;
  }
  .success-box {
    background-color: #f0fdf4;
    border: 1px solid #22c55e;
    border-radius: 6px;
    padding: 16px;
    margin: 16px 0;
  }
  .success-box h3 {
    margin: 0 0 8px 0;
    font-size: 14px;
    color: #15803d;
    font-weight: 600;
  }
  .success-box p {
    margin: 0;
    font-size: 14px;
    color: #15803d;
  }
  .error-box {
    background-color: #fef2f2;
    border: 1px solid #f87171;
    border-radius: 6px;
    padding: 16px;
    margin: 16px 0;
  }
  .error-box h3 {
    margin: 0 0 8px 0;
    font-size: 14px;
    color: #991b1b;
    font-weight: 600;
  }
  .error-box p {
    margin: 0;
    font-size: 14px;
    color: #991b1b;
  }
`;

// ---------------------------------------------------------------------------
// Template 1: New Leave Request — Manager Notification
// ---------------------------------------------------------------------------

export function renderLeaveRequestSubmitted(
  ctx: NotificationContext
): { subject: string; html: string } {
  const subject = `[HCM] Leave Request Submitted: ${escapeHtml(ctx.employeeName)} — ${ctx.startDate} to ${ctx.endDate}`

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Leave Request Submitted</title>
<style>${baseCss}</style>
</head>
<body>
<div class="container">
  <div class="header">
    <h1>Leave Request Submitted</h1>
  </div>
  <div class="content">
    <p>Hello ${escapeHtml(ctx.employeeName.split(" ")[0])},</p>
    <p>A new leave request has been submitted and requires your approval:</p>

    <div class="detail-row">
      <span class="detail-label">Employee:</span>
      <span class="detail-value">${escapeHtml(ctx.employeeName)}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Leave Type:</span>
      <span class="detail-value">${escapeHtml(ctx.leaveTypeName)}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Start Date:</span>
      <span class="detail-value">${ctx.startDate}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">End Date:</span>
      <span class="detail-value">${ctx.endDate}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Duration:</span>
      <span class="detail-value">${ctx.daysRequested} day${ctx.daysRequested !== 1 ? "s" : ""}</span>
    </div>
    ${ctx.reason ? `
    <div class="detail-row">
      <span class="detail-label">Reason:</span>
      <span class="detail-value">${escapeHtml(ctx.reason)}</span>
    </div>
    ` : ""}

    <div class="button-container" style="margin: 24px 0;">
      <a href="${ctx.dashboardUrl}" class="button">Review Request</a>
    </div>

    <p>Please review and approve or reject this request from the MSS Approval Dashboard.</p>
    <p>This notification was sent automatically. Please do not reply to this email.</p>
  </div>
  <div class="footer">
    <p>Premium BPO Solutions · HCM Platform</p>
    <p>This is an automated notification. Do not reply.</p>
  </div>
</div>
</body>
</html>
`

  return { subject, html }
}

// ---------------------------------------------------------------------------
// Template 2: Leave Approved — Employee Notification
// ---------------------------------------------------------------------------

export function renderLeaveRequestApproved(
  ctx: NotificationContext
): { subject: string; html: string } {
  const subject = `[HCM] Leave Request Approved — ${escapeHtml(ctx.leaveTypeName)} (${ctx.startDate} to ${ctx.endDate})`

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Leave Request Approved</title>
<style>${baseCss}</style>
</head>
<body>
<div class="container">
  <div class="header" style="background-color: #166534;">
    <h1>Leave Request Approved</h1>
  </div>
  <div class="content">
    <div class="success-box">
      <h3>Your leave request has been approved</h3>
      <p>Congratulations ${escapeHtml(ctx.employeeName)}, your leave request has been approved by your manager/HR.</p>
    </div>

    <div class="detail-row">
      <span class="detail-label">Leave Type:</span>
      <span class="detail-value">${escapeHtml(ctx.leaveTypeName)}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Start Date:</span>
      <span class="detail-value">${ctx.startDate}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">End Date:</span>
      <span class="detail-value">${ctx.endDate}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Duration:</span>
      <span class="detail-value">${ctx.daysRequested} day${ctx.daysRequested !== 1 ? "s" : ""}</span>
    </div>
    ${ctx.decidedBy ? `
    <div class="detail-row">
      <span class="detail-label">Decided By:</span>
      <span class="detail-value">${escapeHtml(ctx.decidedBy)}</span>
    </div>
    ` : ""}
    ${ctx.decidedAt ? `
    <div class="detail-row">
      <span class="detail-label">Decision Date:</span>
      <span class="detail-value">${ctx.decidedAt}</span>
    </div>
    ` : ""}

    <div class="divider"></div>

    <div class="detail-row">
      <span class="detail-label">Available Balance:</span>
      <span class="detail-value" style="font-weight: 700; color: #166534;">${ctx.availableDays !== undefined ? ctx.availableDays.toFixed(1) : "N/A"} days</span>
    </div>

    <p>Your updated leave balance is reflected above. You can view your full leave balance details in the MSS portal.</p>
    <div class="button-container" style="margin: 24px 0;">
      <a href="${ctx.dashboardUrl}" class="button">View My Leave Balance</a>
    </div>
  </div>
  <div class="footer">
    <p>Premium BPO Solutions · HCM Platform</p>
    <p>This is an automated notification. Do not reply.</p>
  </div>
</div>
</body>
</html>
`

  return { subject, html }
}

// ---------------------------------------------------------------------------
// Template 3: Leave Rejected — Employee Notification
// ---------------------------------------------------------------------------

export function renderLeaveRequestRejected(
  ctx: NotificationContext
): { subject: string; html: string } {
  const subject = `[HCM] Leave Request Not Approved — ${escapeHtml(ctx.leaveTypeName)} (${ctx.startDate} to ${ctx.endDate})`

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Leave Request Not Approved</title>
<style>${baseCss}</style>
</head>
<body>
<div class="container">
  <div class="header" style="background-color: #991b1b;">
    <h1>Leave Request Not Approved</h1>
  </div>
  <div class="content">
    <div class="error-box">
      <h3>Your leave request could not be approved</h3>
      <p>Hello ${escapeHtml(ctx.employeeName)}, your leave request for ${escapeHtml(ctx.leaveTypeName)} has been reviewed and could not be approved at this time.</p>
    </div>

    <div class="detail-row">
      <span class="detail-label">Leave Type:</span>
      <span class="detail-value">${escapeHtml(ctx.leaveTypeName)}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Start Date:</span>
      <span class="detail-value">${ctx.startDate}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">End Date:</span>
      <span class="detail-value">${ctx.endDate}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Duration:</span>
      <span class="detail-value">${ctx.daysRequested} day${ctx.daysRequested !== 1 ? "s" : ""}</span>
    </div>
    ${ctx.reason ? `
    <div class="detail-row">
      <span class="detail-label">Reason for Request:</span>
      <span class="detail-value">${escapeHtml(ctx.reason)}</span>
    </div>
    ` : ""}
    ${ctx.decidedBy ? `
    <div class="detail-row">
      <span class="detail-label">Decided By:</span>
      <span class="detail-value">${escapeHtml(ctx.decidedBy)}</span>
    </div>
    ` : ""}
    ${ctx.decidedAt ? `
    <div class="detail-row">
      <span class="detail-label">Decision Date:</span>
      <span class="detail-value">${ctx.decidedAt}</span>
    </div>
    ` : ""}

    <div class="divider"></div>

    <div class="detail-row">
      <span class="detail-label">Available Balance:</span>
      <span class="detail-value">${ctx.availableDays !== undefined ? ctx.availableDays.toFixed(1) : "N/A"} days</span>
    </div>

    <p>You may submit a new request with adjusted dates or contact your manager/HR to discuss further.</p>
    <div class="button-container" style="margin: 24px 0;">
      <a href="${ctx.dashboardUrl}" class="button">View My Leave Balance</a>
    </div>
  </div>
  <div class="footer">
    <p>Premium BPO Solutions · HCM Platform</p>
    <p>This is an automated notification. Do not reply.</p>
  </div>
</div>
</body>
</html>
`

  return { subject, html }
}

// ---------------------------------------------------------------------------
// Template 4: HR Escalation — Extended Leave Request
// ---------------------------------------------------------------------------

export function renderHrEscalation(
  ctx: NotificationContext
): { subject: string; html: string } {
  const subject = `[HCM] HR Escalation: Leave Request Exceeds Threshold — ${escapeHtml(ctx.employeeName)} — ${ctx.startDate} to ${ctx.endDate}`

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>HR Escalation: Leave Request</title>
<style>${baseCss}</style>
</head>
<body>
<div class="container">
  <div class="header" style="background-color: #92400e;">
    <h1>HR Escalation Required</h1>
  </div>
  <div class="content">
    <div class="alert-box">
      <h3>Leave request exceeds escalation threshold</h3>
      <p>This leave request exceeds the configured escalation threshold and requires HR review.</p>
    </div>

    <div class="detail-row">
      <span class="detail-label">Employee:</span>
      <span class="detail-value">${escapeHtml(ctx.employeeName)}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Leave Type:</span>
      <span class="detail-value">${escapeHtml(ctx.leaveTypeName)}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Start Date:</span>
      <span class="detail-value">${ctx.startDate}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">End Date:</span>
      <span class="detail-value">${ctx.endDate}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Duration:</span>
      <span class="detail-value">${ctx.daysRequested} day${ctx.daysRequested !== 1 ? "s" : ""}</span>
    </div>
    ${ctx.reason ? `
    <div class="detail-row">
      <span class="detail-label">Reason:</span>
      <span class="detail-value">${escapeHtml(ctx.reason)}</span>
    </div>
    ` : ""}

    <div class="button-container" style="margin: 24px 0;">
      <a href="${ctx.dashboardUrl}" class="button">Review Request</a>
    </div>

    <p>Please review this request and make a decision in the MSS Approval Dashboard.</p>
  </div>
  <div class="footer">
    <p>Premium BPO Solutions · HCM Platform</p>
    <p>This is an automated notification. Do not reply.</p>
  </div>
</div>
</body>
</html>
`

  return { subject, html }
}

// ---------------------------------------------------------------------------
// Template 5: Notification Delivery Failure — Operations Alert
// ---------------------------------------------------------------------------

export function renderNotificationFailed(
  ctx: NotificationContext
): { subject: string; html: string } {
  const subject = `[HCM ALERT] Notification Delivery Failed — ${escapeHtml(ctx.employeeName)} — ${ctx.startDate} to ${ctx.endDate}`

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Notification Delivery Failure</title>
<style>${baseCss}</style>
</head>
<body>
<div class="container">
  <div class="header" style="background-color: #991b1b;">
    <h1>Notification Delivery Failure</h1>
  </div>
  <div class="content">
    <div class="error-box">
      <h3>An email notification could not be delivered</h3>
      <p>An automated notification failed to send and has entered the dead-letter queue. Operational review is required.</p>
    </div>

    <div class="detail-row">
      <span class="detail-label">Employee:</span>
      <span class="detail-value">${escapeHtml(ctx.employeeName)}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Recipient:</span>
      <span class="detail-value">${escapeHtml(ctx.employeeEmail)}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Leave Type:</span>
      <span class="detail-value">${escapeHtml(ctx.leaveTypeName)}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Dates:</span>
      <span class="detail-value">${ctx.startDate} to ${ctx.endDate}</span>
    </div>
    <div class="detail-row">
      <span class="detail-label">Error Details:</span>
      <span class="detail-value">${escapeHtml(ctx.reason)}</span>
    </div>

    <div class="button-container" style="margin: 24px 0;">
      <a href="${ctx.dashboardUrl}" class="button">Open MSS Dashboard</a>
    </div>

    <p>Please review the notification log in the HCM platform and take appropriate action.</p>
  </div>
  <div class="footer">
    <p>Premium BPO Solutions · HCM Platform</p>
    <p>This is an automated alert. Do not reply.</p>
  </div>
</div>
</body>
</html>
`

  return { subject, html }
}
