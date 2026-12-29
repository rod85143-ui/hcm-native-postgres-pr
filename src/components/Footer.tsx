import { Building2 } from "lucide-react"

export default function Footer() {
  return (
    <footer className="border-t border-border bg-white">
      <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-t border-border pt-6">
          <div className="flex items-center gap-2">
            <Building2 className="h-5 w-5 text-muted" aria-hidden="true" />
            <span className="text-sm font-semibold text-foreground">Premium BPO Solutions</span>
          </div>
          <span className="text-xs text-muted">
            © {new Date().getFullYear()} Premium BPO Solutions. All rights reserved.
          </span>
        </div>
      </div>
    </footer>
  )
}