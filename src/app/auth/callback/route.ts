import { NextResponse } from "next/server"
import {
  createServerSupabaseClient,
  getServiceSupabaseClient,
} from "@/lib/supabase/server"

export async function GET(request: Request) {
  const callbackUrl = new URL(request.url)
  const code = callbackUrl.searchParams.get("code")
  if (!code) {
    return NextResponse.json({ error: "OAuth callback is missing its code." }, { status: 400 })
  }

  const supabase = await createServerSupabaseClient()
  if (!supabase) {
    return NextResponse.json({ error: "Supabase is not configured." }, { status: 500 })
  }
  const rejectSession = async (message: string, status: number) => {
    const { error: signOutError } = await supabase.auth.signOut()
    return NextResponse.json(
      { error: signOutError ? `${message} Sign-out failed: ${signOutError.message}` : message },
      { status },
    )
  }

  const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code)
  if (exchangeError) {
    return NextResponse.json(
      { error: `OAuth code exchange failed: ${exchangeError.message}` },
      { status: 401 },
    )
  }

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser()
  if (userError || !user?.email || !user.email_confirmed_at) {
    return rejectSession("The SSO session has no verified employee email.", 403)
  }
  if (user.app_metadata.provider !== "azure") {
    return rejectSession(
      "Only Microsoft Entra sign-ins can be mapped to employee records.",
      403,
    )
  }

  const service = getServiceSupabaseClient()
  if (!service) {
    return rejectSession(
      "SUPABASE_SERVICE_ROLE_KEY is required to initialize SSO roles.",
      500,
    )
  }

  const normalizedEmail = user.email.trim().toLowerCase()
  const { data: employee, error: employeeError } = await service
    .from("employees")
    .select("id, employment_status")
    .eq("work_email", normalizedEmail)
    .maybeSingle()
  if (employeeError) {
    return rejectSession(`Employee lookup failed: ${employeeError.message}`, 500)
  }
  if (!employee || employee.employment_status === "terminated") {
    return rejectSession(
      "No active employee record matches this verified SSO email.",
      403,
    )
  }

  const { data: role, error: roleError } = await service
    .from("user_roles")
    .select("employee_id")
    .eq("user_id", user.id)
    .maybeSingle()
  if (roleError) {
    return rejectSession(`Role lookup failed: ${roleError.message}`, 500)
  }
  if (role?.employee_id && role.employee_id !== employee.id) {
    return rejectSession(
      "This SSO account is already mapped to a different employee.",
      409,
    )
  }

  if (role) {
    if (!role.employee_id) {
      const { error: mappingError } = await service
        .from("user_roles")
        .update({ employee_id: employee.id })
        .eq("user_id", user.id)
      if (mappingError) {
        return rejectSession(
          `Employee role mapping failed: ${mappingError.message}`,
          500,
        )
      }
    }
  } else {
    const { error: insertError } = await service.from("user_roles").insert({
      user_id: user.id,
      employee_id: employee.id,
      role: "employee",
    })
    if (insertError && insertError.code !== "23505") {
      return rejectSession(
        `Employee role initialization failed: ${insertError.message}`,
        500,
      )
    }
  }

  const { data: verifiedRole, error: verifyRoleError } = await service
    .from("user_roles")
    .select("employee_id")
    .eq("user_id", user.id)
    .maybeSingle()
  if (verifyRoleError || verifiedRole?.employee_id !== employee.id) {
    return rejectSession(
      `Could not verify the SSO employee mapping: ${verifyRoleError?.message ?? "Mapping mismatch."}`,
      500,
    )
  }

  const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession()
  if (refreshError || !refreshed.session) {
    return rejectSession(
      `Could not refresh the mapped SSO session: ${refreshError?.message ?? "No session returned."}`,
      500,
    )
  }

  const requestedNext = callbackUrl.searchParams.get("next")
  const next =
    requestedNext?.startsWith("/") &&
    !requestedNext.startsWith("//") &&
    !requestedNext.includes("\\")
      ? requestedNext
      : "/"
  return NextResponse.redirect(new URL(next, callbackUrl.origin))
}
