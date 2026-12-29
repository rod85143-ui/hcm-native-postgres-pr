import "server-only"
import { Pool } from "pg"

const connectionString =
  process.env.HCM_DATABASE_URL ||
  process.env.DATABASE_URL

if (!connectionString) {
  throw new Error("HCM_DATABASE_URL or DATABASE_URL is required")
}

/**
 * Native PostgreSQL connection pool (replaces Supabase client).
 * Use hcm_app role for app queries; hcm_worker for background jobs.
 */
export const pool = new Pool({
  connectionString,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
})

/**
 * Run a parameterized SQL query and return rows.
 */
export async function query<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = []
): Promise<T[]> {
  const result = await pool.query<T>(sql, params)
  return result.rows
}

/**
 * Run a parameterized SQL query and return the first row (or null).
 */
export async function queryOne<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = []
): Promise<T | null> {
  const result = await pool.query<T>(sql, params)
  return result.rows[0] ?? null
}

/**
 * Run a parameterized SQL query and return row count.
 */
export async function execute(
  sql: string,
  params: unknown[] = []
): Promise<number> {
  const result = await pool.query(sql, params)
  return result.rowCount ?? 0
}

/**
 * Acquire a client from the pool for transactions.
 */
export async function getClient() {
  return pool.connect()
}

/**
 * Close the pool (useful for tests / shutdown).
 */
export async function closePool() {
  await pool.end()
}

/**
 * Set session-level custom variables for RLS.
 * Call this after authenticating the user to set app.employee_id and
 * app.user_role, which are read by app.current_employee_id() and
 * app.current_user_role().
 */
export async function setSessionContext(
  client: Parameters<typeof getClient>[0],
  employeeId: string | null,
  userRole: string | null
) {
  await client.query("SET LOCAL app.employee_id = $1", [
    employeeId ?? "",
  ])
  await client.query("SET LOCAL app.user_role = $1", [userRole ?? ""])
}

/**
 * Set session context on the pool (for standalone queries outside a
 * transaction).
 */
export async function setPoolSessionContext(
  employeeId: string | null,
  userRole: string | null
) {
  await pool.query("SET app.employee_id = $1", [employeeId ?? ""])
  await pool.query("SET app.user_role = $1", [userRole ?? ""])
}