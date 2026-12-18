
import { NextResponse, type NextRequest } from "next/server"
import { createServerClient } from "@supabase/ssr"
import { safeInternalPath } from "@/lib/auth-redirect"
import { isLocalDemoMode } from "@/lib/app-config"

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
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

  if (!url || !anonKey) {
    if (demoMode || isLogin || isCallback) {
      return nextResponse()
    }
    return unavailable("Supabase is not configured for this deployment.")
  }

  let response = nextResponse()
  const supabase = createServerClient(url, anonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          )
          response = nextResponse()
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          )
        },
      },
    })

  let user = null
  let getUserError: { name?: string; code?: string; message?: string } | null =
    null
  try {
    const {
      data: { user: u },
      error,
    } = await supabase.auth.getUser()
    user = u
    getUserError = error
  } catch (err) {
    // A stale/invalid refresh token cookie causes Supabase to throw
    // AuthApiError (refresh_token_not_found) instead of returning an error
    // object. Treat it as an anonymous session so the request falls through
    // to the login redirect instead of crashing the middleware.
    getUserError = err as { name?: string; code?: string; message?: string }
  }

  if (getUserError && !demoMode) {
    // No session cookie is the normal anonymous state — fall through so the
    // request is redirected to /login below instead of failing with 503.
    const isMissingSession =
      getUserError.name === "AuthSessionMissingError" ||
      getUserError.code === "session_not_found" ||
      getUserError.code === "refresh_token_not_found"
    if (!isMissingSession && !isLogin && !isCallback) {
      return unavailable("Unable to verify your sign-in with Supabase right now.")
    }
  }

  let accountAuthorized = demoMode
  if (user && !demoMode) {
    const { data: role, error: roleError } = await supabase
      .from("user_roles")
      .select("employee_id, role")
      .eq("user_id", user.id)
      .maybeSingle()
    if (roleError) {
      return unavailable("Unable to verify your employee account with Supabase.")
    }
    if (!role) {
      if (!isLogin && !isCallback) {
        return forbidden("This account is not mapped to an HCM employee.")
      }
    } else if (!role.employee_id) {
      if (["hr_admin", "super_admin", "finance_admin"].includes(role.role)) {
        accountAuthorized = true
      } else if (!isLogin && !isCallback) {
        return forbidden("This account is not mapped to an HCM employee.")
      }
    } else {
      const { data: employee, error: employeeError } = await supabase
        .from("employees")
        .select("employment_status")
        .eq("id", role.employee_id)
        .maybeSingle()
      if (employeeError) {
        return unavailable("Unable to verify your employee status with Supabase.")
      }
      if (!employee || employee.employment_status === "terminated") {
        if (!isLogin && !isCallback) {
          return forbidden("This employee account is inactive.")
        }
      } else {
        accountAuthorized = true
      }
    }
  }

  if (isLogin) {
    if (!user || !accountAuthorized) return response
    const target = safeInternalPath(request.nextUrl.searchParams.get("next"))
    const redirect = NextResponse.redirect(new URL(target, request.url))
    response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie))
    return redirect
  }

  if (isCallback) return response
  if (user && !accountAuthorized && !demoMode) {
    return forbidden("This employee account is inactive or is not mapped to HCM.")
  }
  if (!user && !demoMode) {
    if (isApi) {
      const unauthorized = NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      )
      response.cookies.getAll().forEach((cookie) => unauthorized.cookies.set(cookie))
      return unauthorized
    }
    const loginUrl = request.nextUrl.clone()
    loginUrl.pathname = "/login"
    loginUrl.search = ""
    loginUrl.searchParams.set("next", `${pathname}${search}`)
    const redirect = NextResponse.redirect(loginUrl)
    response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie))
    return redirect
  }

  return response
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|.*\\.[^/]+$).*)",
  ],
}
