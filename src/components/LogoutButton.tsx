"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { LogOut } from "lucide-react"
import { createClient } from "@/lib/supabase/client"

export default function LogoutButton() {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)

  const handleSignOut = async () => {
    const supabase = createClient()
    if (!supabase) {
      setError("Supabase is not configured; sign-out could not be completed.")
      return
    }

    const { error: signOutError } = await supabase.auth.signOut()
    if (signOutError) {
      setError(`Sign-out failed: ${signOutError.message}`)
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
