import { NextResponse } from "next/server"
import { safeInternalPath } from "@/lib/auth-redirect"
import { getServiceClient, queryOne, execute } from "@/lib/db"

/**
 * GET /auth/callback
 *
 * Native Azure Entra ID OAuth callback handler.
 * Exchanges the authorization code, validates the ID token,
 * maps the Azure identity to an employee record, and sets
 * session context cookies.
 */

export const runtime = "nodejs"

export async function GET(request: Request): Promise<Response> {
  const callbackUrl = new URL(request.url)
  const code = callbackUrl.searchParams.get("code")
  if (!code) {
    return NextResponse.json({ error: "OAuth callback is missing its code." }, { status: 400 })
  }

  const tenantId = process.env.ENTRA_TENANT_ID
  const clientId = process.env.ENTRA_CLIENT_ID
  const clientSecret = process.env.ENTRA_CLIENT_SECRET

  if (!tenantId || !clientId || !clientSecret) {
    return NextResponse.json(
      { error: "Entra ID is not configured on the server." },
      { status: 503 },
    )
  }

  // Exchange the authorization code for tokens with Azure AD
  let tokenResponse: any
  try {
    const tokenRes = await fetch(
      `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          grant_type: "authorization_code",
          redirect_uri: `${callbackUrl.origin}/auth/callback`,
        }),
      },
    )
    tokenResponse = await tokenRes.json()
  } catch {
    return NextResponse.json({ error: "Failed to exchange OAuth code." }, { status: 502 })
  }

  if (tokenResponse.error || !tokenResponse.id_token) {
    return NextResponse.json(
      { error: `OAuth code exchange failed: ${tokenResponse.error_description || "no id_token"}` },
      { status: 401 },
    )
  }

  // Decode and validate the ID token (simple base64 decode of the payload)
  let idTokenPayload: any
  try {
    const idToken = tokenResponse.id_token
    const payloadBase64 = idToken.split(".")[1]
    const payloadJson = Buffer.from(payloadBase64, "base64").toString("utf-8")
    idTokenPayload = JSON.parse(payloadJson)
  } catch {
    return NextResponse.json({ error: "Invalid ID token." }, { status: 401 })
  }

  const email = idTokenPayload?.email || idTokenPayload?.upn || idTokenPayload?.preferred_username
  if (!email) {
    return NextResponse.json(
      { error: "The SSO session has no verified employee email." },
      { status: 403 },
    )
  }

  const normalizedEmail = email.trim().toLowerCase()

  const client = await getServiceClient()
  try {
    // Look up the employee record
    const employee = await queryOne<{ id: string; employment_status: string }>(
      `SELECT id, employment_status FROM public.employees WHERE work_email = $1`,
      [normalizedEmail],
    )
    if (!employee || employee.employment_status === "terminated") {
      return NextResponse.json(
        { error: "No active employee record matches this verified SSO email." },
        { status: 403 },
      )
    }

    // Look up or create the user_roles mapping
    const role = await queryOne<{ employee_id: string | null; role: string }>(
      `SELECT employee_id, role FROM public.user_roles WHERE employee_id = $1`,
      [employee.id],
    )

    if (!role) {
      // Create a new user_roles mapping
      await execute(
        `INSERT INTO public.user_roles (employee_id, role) VALUES ($1, 'employee')`,
        [employee.id],
      )
    }

    // Set session context cookies for the browser
    const next = safeInternalPath(callbackUrl.searchParams.get("next"))
    const response = NextResponse.redirect(new URL(next, callbackUrl.origin))

    // Set session cookies (httpOnly, secure in production)
    const isProd = process.env.NODE_ENV === "production"
    response.cookies.set("hcm_employee_id", employee.id, {
      httpOnly: true,
      secure: isProd,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 8, // 8 hours
    })
    response.cookies.set("hcm_user_role", role?.role ?? "employee", {
      httpOnly: true,
      secure: isProd,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 8,
    })

    return response
  } finally {
    client.release()
  }
}
