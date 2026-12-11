import { cookies } from "next/headers"
import { createClient } from "@supabase/supabase-js"
import { createServerClient } from "@supabase/ssr"
import type { Database } from "@/types/database.types"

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
          // Called from a Server Component — safe to ignore when middleware
          // refreshes sessions.
        }
      },
    },
  })
}

/**
 * Live-data client: only when Supabase is configured AND the visitor is
 * actually signed in. Anonymous visitors get the demo fixture instead of
 * empty RLS-filtered result sets (all read policies are `to authenticated`).
 */
export async function getLiveSupabaseClient() {
  const supabase = await createServerSupabaseClient()
  if (!supabase) return null
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return user ? supabase : null
}

/** Signed-in session user, or null (demo mode). */
export async function getServerUser() {
  const supabase = await createServerSupabaseClient()
  if (!supabase) return null
  const {
    data: { user },
  } = await supabase.auth.getUser()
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
