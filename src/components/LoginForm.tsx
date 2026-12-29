"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, Building2, CircleAlert, Loader2, LogIn } from "lucide-react"
import { safeInternalPath } from "@/lib/auth-redirect"

export default function LoginForm({
  demoModeEnabled,
}: {
  demoModeEnabled: boolean
}) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const ssoReady = Boolean(
    process.env.NEXT_PUBLIC_ENTRA_CLIENT_ID &&
      process.env.NEXT_PUBLIC_ENTRA_TENANT_ID,
  )

  const handleSignIn = async () => {
    const nextPath = safeInternalPath(
      new URLSearchParams(window.location.search).get("next"),
    )
    setLoading(true)
    setError(null)

    const tenantId = process.env.NEXT_PUBLIC_ENTRA_TENANT_ID
    const clientId = process.env.NEXT_PUBLIC_ENTRA_CLIENT_ID
    const redirectUri = `${window.location.origin}/auth/callback`
    const scope = "openid email profile"
    const state = encodeURIComponent(JSON.stringify({ next: nextPath }))

    const authUrl = `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/authorize` +
      `?client_id=${encodeURIComponent(clientId ?? "")}` +
      `&response_type=code` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}` +
      `&scope=${encodeURIComponent(scope)}` +
      `&state=${encodeURIComponent(state)}`

    window.location.href = authUrl
  }

  /** Demo account sign-in (email + password) for the staging review. */
  const handleDemoSignIn = async (e: React.FormEvent) => {
    e.preventDefault()
    const nextPath = safeInternalPath(
      new URLSearchParams(window.location.search).get("next"),
    )
    setLoading(true)
    setError(null)

    try {
      const res = await fetch("/api/auth/demo-signin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password, next: nextPath }),
      })
      if (!res.ok) {
        const err = await res.json()
        setError(err.error || "Demo sign-in failed.")
        setLoading(false)
        return
      }
      router.replace(nextPath)
      router.refresh()
    } catch {
      setError("Demo sign-in failed: unable to reach the server.")
      setLoading(false)
    }
  }

  return (
    <div className="w-full max-w-md">
      <div className="rounded-2xl bg-surface p-8 shadow-sm ring-1 ring-border">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
            <Building2 className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="leading-tight">
            <p className="text-sm font-semibold text-foreground">Premium BPO</p>
            <p className="text-xs text-muted">HCM Platform</p>
          </div>
        </div>

        <h1 className="mt-6 text-2xl font-semibold tracking-tight text-foreground">
          Sign in to HCM Platform
        </h1>
        <p className="mt-1 text-sm text-muted">
          hcm.premiumbposolutions.com · Premium BPO Solutions
        </p>

        {ssoReady ? (
          <button
            type="button"
            onClick={handleSignIn}
            disabled={loading}
            className="mt-8 inline-flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Building2 className="h-4 w-4" aria-hidden="true" />
            )}
            {loading ? "Redirecting..." : "Sign in with Corporate SSO (Microsoft Entra ID)"}
          </button>
        ) : (
          <>
            <button
              type="button"
              disabled
              className="mt-8 inline-flex min-h-[48px] w-full cursor-not-allowed items-center justify-center gap-2.5 rounded-xl bg-slate-100 px-4 text-sm font-semibold text-slate-400 ring-1 ring-inset ring-slate-200"
            >
              <Building2 className="h-4 w-4" aria-hidden="true" />
              Sign in with Corporate SSO (Microsoft Entra ID)
            </button>
            <p className="mt-4 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs leading-relaxed text-amber-800 ring-1 ring-inset ring-amber-200" role="note">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              Entra ID is not configured. Sign-in is unavailable until the
              deployment has valid Entra ID settings.
            </p>
          </>
        )}

        {error && (
          <p className="mt-4 text-sm text-rose-600" role="alert">
            {error}
          </p>
        )}

        {/* Demo account sign-in (staging review) */}
        {ssoReady && (
          <div className="mt-6 border-t border-border pt-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">
              Demo accounts (staging review)
            </p>
            <form onSubmit={handleDemoSignIn} className="mt-3 space-y-3">
              <div>
                <label
                  htmlFor="demo-email"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  Corporate email
                </label>
                <input
                  id="demo-email"
                  type="email"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="sana.malik@premiumbposolutions.com"
                  className="h-10 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition placeholder:text-muted focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                />
              </div>
              <div>
                <label
                  htmlFor="demo-password"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  Password
                </label>
                <input
                  id="demo-password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="h-10 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                )}
                Sign in with demo account
              </button>
              <p className="text-[11px] leading-relaxed text-muted">
                Team accounts Noor and Abdullah should use Corporate SSO. The
                optional password review account is Sana Malik (HR admin); see
                SETUP.md §2b.
              </p>
            </form>
          </div>
        )}
      </div>

      {demoModeEnabled && (
        <p className="mt-6 text-center">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm font-medium text-muted transition hover:text-indigo-700"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Continue in local demo mode
          </Link>
        </p>
      )}
    </div>
  )
}
