/**
 * Browser-side database client replacement.
 * In native PostgreSQL mode, the browser does not have direct DB access.
 * All data access goes through Next.js API routes which use the server-side
 * pool in @/lib/db.
 *
 * This module is kept for compatibility with components that previously
 * imported createClient / isSupabaseConfigured from @/lib/supabase/client.
 */
export function createClient() {
  return null
}

export function isSupabaseConfigured(): boolean {
  return false
}