"use client"

import { useMemo, useState } from "react"
import { ChevronDown, Search } from "lucide-react"
import { cn } from "@/lib/cn"

export type SelectOption = { id: string; label: string }

const fieldClass =
  "h-11 w-full rounded-lg border border-border bg-white pl-9 pr-8 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"

/**
 * Searchable single-select for long option lists (managers, employees).
 * Typing filters options by label; picking an option closes the dropdown.
 * `emptyLabel` optionally renders a first pseudo-option that clears the value.
 */
export default function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = "Search…",
  emptyLabel,
  disabled = false,
}: {
  options: SelectOption[]
  value: string
  onChange: (id: string) => void
  placeholder?: string
  emptyLabel?: string
  disabled?: boolean
}) {
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)

  const selected = options.find((o) => o.id === value) ?? null
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((o) => o.label.toLowerCase().includes(q))
  }, [options, query])

  function pick(id: string) {
    onChange(id)
    setQuery("")
    setOpen(false)
  }

  return (
    <div className="relative">
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
        aria-hidden="true"
      />
      <input
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-label={placeholder}
        autoComplete="off"
        disabled={disabled}
        value={open ? query : (selected?.label ?? query)}
        placeholder={placeholder}
        onChange={(e) => {
          setQuery(e.target.value)
          setOpen(true)
        }}
        onFocus={() => {
          setQuery("")
          setOpen(true)
        }}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false)
        }}
        className={cn(fieldClass, "disabled:cursor-not-allowed disabled:opacity-60")}
      />
      <ChevronDown
        className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
        aria-hidden="true"
      />
      {open && !disabled && (
        <ul
          role="listbox"
          className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-lg border border-border bg-white py-1 shadow-lg"
        >
          {emptyLabel !== undefined && (
            <li>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault()
                  pick("")
                }}
                className={cn(
                  "block w-full px-3 py-2 text-left text-sm text-slate-600 transition hover:bg-indigo-50",
                  value === "" && "bg-indigo-50 font-medium text-indigo-700",
                )}
              >
                {emptyLabel}
              </button>
            </li>
          )}
          {filtered.map((option) => (
            <li key={option.id}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault()
                  pick(option.id)
                }}
                className={cn(
                  "block w-full px-3 py-2 text-left text-sm text-slate-700 transition hover:bg-indigo-50",
                  option.id === value && "bg-indigo-50 font-medium text-indigo-700",
                )}
              >
                {option.label}
              </button>
            </li>
          ))}
          {filtered.length === 0 && (
            <li className="px-3 py-2 text-sm text-muted">No matches found.</li>
          )}
        </ul>
      )}
    </div>
  )
}
