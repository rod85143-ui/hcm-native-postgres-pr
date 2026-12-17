"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  ChevronsUp,
  Loader2,
  Pencil,
  X,
} from "lucide-react"
import type { OrgNode } from "@/lib/data"
import { Avatar } from "@/components/Avatar"
import { StatusPill } from "@/components/StatusPill"
import SearchableSelect, { type SelectOption } from "@/components/SearchableSelect"
import { cn } from "@/lib/cn"

/** Default: nodes shallower than depth 2 are expanded (three levels visible). */
const DEFAULT_EXPANDED_DEPTH = 2

function defaultCollapsed(roots: OrgNode[]): Set<string> {
  const collapsed = new Set<string>()
  const walk = (node: OrgNode, depth: number) => {
    if (node.children.length > 0 && depth >= DEFAULT_EXPANDED_DEPTH) {
      collapsed.add(node.id)
    }
    node.children.forEach((child) => walk(child, depth + 1))
  }
  roots.forEach((root) => walk(root, 0))
  return collapsed
}

function allParentIds(roots: OrgNode[]): Set<string> {
  const ids = new Set<string>()
  const walk = (node: OrgNode) => {
    if (node.children.length > 0) ids.add(node.id)
    node.children.forEach(walk)
  }
  roots.forEach(walk)
  return ids
}

function countNodes(roots: OrgNode[]): number {
  return roots.reduce(
    (sum, node) => sum + 1 + countNodes(node.children),
    0,
  )
}

function subtreeIds(node: OrgNode): Set<string> {
  const ids = new Set<string>([node.id])
  for (const child of node.children) {
    subtreeIds(child).forEach((id) => ids.add(id))
  }
  return ids
}

function EditPanel({
  node,
  parentId,
  options,
  onClose,
}: {
  node: OrgNode
  parentId: string | null
  options: SelectOption[]
  onClose: () => void
}) {
  const router = useRouter()
  const [managerId, setManagerId] = useState(parentId ?? "")
  const [title, setTitle] = useState(node.title)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  async function save() {
    setSaving(true)
    setError("")
    try {
      const res = await fetch("/api/employees/update-hierarchy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employee_id: node.id,
          manager_id: managerId || null,
          title: title.trim(),
        }),
      })
      const result = (await res.json()) as { error?: string; message?: string }
      if (!res.ok) {
        setError(result.error ?? "Update failed.")
        return
      }
      onClose()
      router.refresh()
    } catch {
      setError("Network error. Please try again.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mt-2 w-72 rounded-xl bg-surface p-3 text-left shadow-md ring-1 ring-indigo-200">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">
          Edit position
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close editor"
          className="inline-flex h-6 w-6 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      <label className="mt-2 block space-y-1 text-xs font-medium text-slate-600">
        Job title
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={120}
          className="h-10 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
        />
      </label>
      <label className="mt-2 block space-y-1 text-xs font-medium text-slate-600">
        Reports to
        <SearchableSelect
          options={options}
          value={managerId}
          onChange={setManagerId}
          placeholder="Search manager"
          emptyLabel="No manager (top of hierarchy)"
        />
      </label>
      {error && (
        <p role="alert" className="mt-2 text-xs text-rose-700">
          {error}
        </p>
      )}
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={save}
          disabled={saving || !title.trim()}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-semibold text-primary-foreground shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
          Save changes
        </button>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex min-h-9 items-center rounded-lg px-3 text-xs font-medium text-slate-600 transition hover:bg-slate-50"
        >
          Cancel
        </button>
      </div>
    </div>
  )
}

function OrgNodeCard({
  node,
  parentId,
  depth,
  collapsed,
  onToggle,
  fullAccess,
  allowedSet,
  isHrAdmin,
  employeeOptions,
  editingId,
  onEditToggle,
}: {
  node: OrgNode
  parentId: string | null
  depth: number
  collapsed: Set<string>
  onToggle: (id: string) => void
  fullAccess: boolean
  allowedSet: Set<string>
  isHrAdmin: boolean
  employeeOptions: SelectOption[]
  editingId: string | null
  onEditToggle: (id: string | null) => void
}) {
  const hasChildren = node.children.length > 0
  const isCollapsed = collapsed.has(node.id)
  const canViewProfile = fullAccess || allowedSet.has(node.id)
  const cardClass =
    "block w-56 rounded-2xl bg-surface p-3 shadow-sm ring-1 ring-border transition" +
    (canViewProfile ? " hover:shadow-md hover:ring-indigo-300" : "")

  const cardBody = (
    <>
      <div className="flex items-center gap-3">
        <Avatar name={node.label} size="md" />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-foreground">
            {node.label}
          </p>
          <p className="truncate text-xs text-muted">{node.title}</p>
        </div>
      </div>
      {fullAccess ? (
        <>
          <div className="mt-3 flex items-center justify-between gap-2">
            <StatusPill status={node.employment_status} />
            <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 ring-1 ring-inset ring-indigo-200">
              {node.direct_reports}{" "}
              {node.direct_reports === 1 ? "report" : "reports"}
            </span>
          </div>
          {node.department && (
            <p className="mt-2 truncate text-[11px] text-muted">
              {node.department}
              {node.location ? ` · ${node.location}` : ""}
            </p>
          )}
        </>
      ) : (
        node.department && (
          <p className="mt-2 truncate text-[11px] text-muted">{node.department}</p>
        )
      )}
    </>
  )

  return (
    <div className="flex flex-col items-center">
      <div className="relative">
        {canViewProfile ? (
          <Link href={`/profile/${node.id}`} className={cardClass}>
            {cardBody}
          </Link>
        ) : (
          <div className={cardClass}>{cardBody}</div>
        )}

        {isHrAdmin && (
          <button
            type="button"
            onClick={() => onEditToggle(editingId === node.id ? null : node.id)}
            aria-label={`Edit ${node.label}'s position`}
            title="Edit title / reporting manager"
            className={cn(
              "absolute -right-2 -top-2 z-10 inline-flex h-7 w-7 items-center justify-center rounded-full shadow-sm ring-1 ring-border transition",
              editingId === node.id
                ? "bg-indigo-600 text-white"
                : "bg-white text-slate-500 hover:bg-indigo-50 hover:text-indigo-700",
            )}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}

        {hasChildren && (
          <button
            type="button"
            onClick={() => onToggle(node.id)}
            aria-label={isCollapsed ? `Expand ${node.label}` : `Collapse ${node.label}`}
            aria-expanded={!isCollapsed}
            className="absolute -bottom-3 left-1/2 z-10 flex h-6 w-6 -translate-x-1/2 items-center justify-center rounded-full bg-white text-slate-500 shadow-sm ring-1 ring-border transition hover:bg-indigo-50 hover:text-indigo-700"
          >
            {isCollapsed ? (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        )}
      </div>

      {isHrAdmin && editingId === node.id && (
        <EditPanel
          key={node.id}
          node={node}
          parentId={parentId}
          options={employeeOptions.filter((o) => !subtreeIds(node).has(o.id))}
          onClose={() => onEditToggle(null)}
        />
      )}

      {hasChildren && !isCollapsed && (
        <>
          <div className="org-stub" aria-hidden="true" />
          <div className="org-children">
            {node.children.map((child) => (
              <div key={child.id} className="org-child">
                <OrgNodeCard
                  node={child}
                  parentId={node.id}
                  depth={depth + 1}
                  collapsed={collapsed}
                  onToggle={onToggle}
                  fullAccess={fullAccess}
                  allowedSet={allowedSet}
                  isHrAdmin={isHrAdmin}
                  employeeOptions={employeeOptions}
                  editingId={editingId}
                  onEditToggle={onEditToggle}
                />
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

export default function OrgChart({
  roots,
  fullAccess = false,
  allowedIds = [],
  isHrAdmin = false,
  employeeOptions = [],
}: {
  roots: OrgNode[]
  /** HR admins, super admins, Department Heads and Chiefs see full detail. */
  fullAccess?: boolean
  /** Profile ids the viewer may open (self + subtree; all when fullAccess). */
  allowedIds?: string[]
  isHrAdmin?: boolean
  employeeOptions?: SelectOption[]
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() =>
    defaultCollapsed(roots),
  )
  const [editingId, setEditingId] = useState<string | null>(null)
  const allowedSet = new Set(allowedIds)

  const toggle = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const total = countNodes(roots)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          <span className="font-semibold text-foreground">{total}</span> people
          {fullAccess
            ? " · click a card to open the profile"
            : " · limited view — general details only; profiles are limited to your team"}
          {isHrAdmin && " · use the pencil on a card to edit title or reporting manager"}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setCollapsed(new Set())}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm font-medium text-foreground shadow-sm transition hover:border-indigo-300 hover:text-indigo-700"
          >
            <ChevronsDown className="h-4 w-4" aria-hidden="true" />
            Expand all
          </button>
          <button
            type="button"
            onClick={() => setCollapsed(allParentIds(roots))}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm font-medium text-foreground shadow-sm transition hover:border-indigo-300 hover:text-indigo-700"
          >
            <ChevronsUp className="h-4 w-4" aria-hidden="true" />
            Collapse all
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl bg-surface p-8 shadow-sm ring-1 ring-border">
        <div className="org-forest min-w-max">
          {roots.map((root) => (
            <OrgNodeCard
              key={root.id}
              node={root}
              parentId={null}
              depth={0}
              collapsed={collapsed}
              onToggle={toggle}
              fullAccess={fullAccess}
              allowedSet={allowedSet}
              isHrAdmin={isHrAdmin}
              employeeOptions={employeeOptions}
              editingId={editingId}
              onEditToggle={setEditingId}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
