import "server-only"
import { cookies } from "next/headers"
import { createClient } from "@supabase/supabase-js"
import { createServerClient } from "@supabase/ssr"
import type { Database } from "@/types/database.types"
import { isLocalDemoMode } from "@/lib/app-config"

/**
 * Server-side Supabase client bound to the request cookies (RLS applies as the
 * signed-in user). Returns null when env vars are not configured.
 */
export async function createServerSupabaseClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anonKey) return null

  const cookieStore = await cookies()
  return createServerClient<Database>(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll()
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          )
        } catch {
          // Called from a Server Component — safe to ignore when proxy
          // refreshes sessions.
        }
      },
    },
  })
}

/**
 * Returns null only when explicit local demo mode is enabled. Live requests
 * require both Supabase configuration and a verified signed-in user.
 */
export async function getLiveSupabaseClient() {
  if (isLocalDemoMode()) return null

  const supabase = await createServerSupabaseClient()
  if (!supabase) {
    throw new Error("Supabase is not configured. Live application data is unavailable.")
  }
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser()
  if (error) {
    throw new Error(`Could not verify the Supabase session: ${error.message}`)
  }
  if (!user) {
    throw new Error("Authentication required to access live application data.")
  }
  return supabase
}

/** Verified signed-in session user, or null when no Supabase session exists. */
export async function getServerUser() {
  const supabase = await createServerSupabaseClient()
  if (!supabase) return null
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser()
  if (error) {
    // A missing session (anonymous request / demo mode) is a normal state,
    // not a verification failure — callers expect null in that case.
    if (
      error.name === "AuthSessionMissingError" ||
      error.code === "session_not_found" ||
      error.code === "refresh_token_not_found"
    ) {
      return null
    }
    throw new Error(`Could not verify the Supabase session: ${error.message}`)
  }
  return user ?? null
}

/**
 * Service-role client (bypasses RLS) for trusted server-side workflows ONLY:
 * used after the user's own RLS-scoped write has already authorised an action
 * (e.g. applying an APPROVED attendance regularisation to attendance_daily,
 * whose write policy is HR-admin only). Never expose to the browser.
 */
export function getServiceSupabaseClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) return null
  return createClient<Database>(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}
