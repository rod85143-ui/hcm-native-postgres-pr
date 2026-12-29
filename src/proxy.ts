
import { NextResponse, type NextRequest } from "next/server"
import { safeInternalPath } from "@/lib/auth-redirect"
import { isLocalDemoMode } from "@/lib/app-config"
import { getClient } from "@/lib/db"

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl
  const isApi = pathname === "/api" || pathname.startsWith("/api/")
  const isLogin = pathname === "/login"
  const isCallback = pathname === "/auth/callback"
  const demoMode = isLocalDemoMode()

  const nextResponse = () => {
    const headers = new Headers(request.headers)
    headers.set("x-hcm-pathname", pathname)
    return NextResponse.next({ request: { headers } })
  }

  const unavailable = (message: string) =>
    isApi
      ? NextResponse.json({ error: message }, { status: 503 })
      : new NextResponse(message, { status: 503 })
  const forbidden = (message: string) =>
    isApi
      ? NextResponse.json({ error: message }, { status: 403 })
      : new NextResponse(message, { status: 403 })

  const response = nextResponse()

  // In native Postgres mode, auth is handled upstream (e.g. Entra ID OIDC
  // middleware validates the JWT and sets x-hcm-employee-id header.
  // Supabase Auth cookies are no longer used.
  const employeeId =
    request.headers.get("x-hcm-employee-id") ?? undefined

  if (!employeeId && !demoMode && !isLogin && !isCallback) {
    if (isApi) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      )
    }
    const loginUrl = request.nextUrl.clone()
    loginUrl.pathname = "/login"
    loginUrl.searchParams.set("next", `${pathname}${search}`)
    return NextResponse.redirect(loginUrl)
  }

  // Verify employee mapping in database (skip in demo mode)
  let accountAuthorized = demoMode
  if (employeeId && !demoMode) {
    try {
      const client = await getClient()
      try {
        const emp = await client.query(
          `SELECT e.employment_status, ur.role
           FROM public.employees e
           LEFT JOIN public.user_roles ur ON ur.employee_id = e.id
           WHERE e.id = $1`,
          [employeeId]
        )
        if (emp.rows.length === 0) {
          if (!isLogin && !isCallback) {
            return forbidden("This account is not mapped to an HCM employee.")
          }
        } else {
          const row = emp.rows[0]
          if (
            row.employment_status === "terminated" &&
            !isLogin &&
            !isCallback
          ) {
            return forbidden("This employee account is inactive.")
          }
          accountAuthorized = true
        }
      } finally {
        client.release()
      }
    } catch {
      return unavailable("Unable to verify your employee account.")
    }
  }

  if (isLogin) {
    if (!employeeId || !accountAuthorized) return response
    const target = safeInternalPath(request.nextUrl.searchParams.get("next"))
    const redirect = NextResponse.redirect(new URL(target, request.url))
    return redirect
  }

  if (isCallback) return response

  if (employeeId && !accountAuthorized && !demoMode) {
    return forbidden("This employee account is inactive or is not mapped to HCM.")
  }

  if (!employeeId && !demoMode) {
    if (isApi) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      )
    }
    const loginUrl = request.nextUrl.clone()
    loginUrl.pathname = "/login"
    loginUrl.searchParams.set("next", `${pathname}${search}`)
    return NextResponse.redirect(loginUrl)
  }

  return response
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|.*\\.[^/]+$).*)",
  ],
}