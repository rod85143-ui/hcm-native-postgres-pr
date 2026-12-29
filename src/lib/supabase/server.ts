import "server-only"
import { Pool } from "pg"

const connectionString =
  process.env.HCM_DATABASE_URL ||
  process.env.DATABASE_URL

if (!connectionString) {
  throw new Error("HCM_DATABASE_URL or DATABASE_URL is required")
}

export const pool = new Pool({
  connectionString,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
})

/**
 * Get the current server user from session context.
 * Reads app.employee_id from the DB session (set by middleware).
 */
export async function getServerUser() {
  try {
    const { rows } = await pool.query(
      "SELECT current_setting('app.employee_id', true)::uuid AS id,
              current_setting('app.user_role', true) AS email"
    )
    const row = rows[0]
    if (!row || !row.id) return null
    return { id: row.id, email: row.email ?? undefined }
  } catch {
    return null
  }
}

export async function closePool() {
  await pool.end()
}