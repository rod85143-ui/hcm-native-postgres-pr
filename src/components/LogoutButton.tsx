"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { LogOut } from "lucide-react"

export default function LogoutButton() {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)

  const handleSignOut = async () => {
    // Native Postgres mode: sign-out is handled by clearing the session cookie
    // via the /api/auth/signout endpoint. The browser client does not have
    // direct database access.
    try {
      const res = await fetch("/api/auth/signout", { method: "POST" })
      if (!res.ok) {
        const err = await res.json()
        setError(err.error || "Sign-out failed.")
        return
      }
    } catch {
      setError("Sign-out failed: unable to reach the server.")
      return
    }

    router.replace("/login")
    router.refresh()
  }

  return (
    <div className="flex flex-col items-end">
      <button
        type="button"
        onClick={handleSignOut}
        className="inline-flex min-h-9 items-center gap-2 rounded-full px-3 text-xs font-medium text-slate-600 ring-1 ring-inset ring-border transition hover:bg-slate-50 hover:text-slate-900"
      >
        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
        Sign out
      </button>
      {error && (
        <span className="mt-1 text-[11px] text-rose-600" role="alert">
          {error}
        </span>
      )}
    </div>
  )
}
