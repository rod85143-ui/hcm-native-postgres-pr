"use client"

import { useState } from "react"
import Link from "next/link"
import { ChevronDown, ChevronRight, ChevronsDown, ChevronsUp } from "lucide-react"
import type { OrgNode } from "@/lib/data"
import { Avatar } from "@/components/Avatar"
import { StatusPill } from "@/components/StatusPill"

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

function OrgNodeCard({
  node,
  depth,
  collapsed,
  onToggle,
}: {
  node: OrgNode
  depth: number
  collapsed: Set<string>
  onToggle: (id: string) => void
}) {
  const hasChildren = node.children.length > 0
  const isCollapsed = collapsed.has(node.id)

  return (
    <div className="flex flex-col items-center">
      <div className="relative">
        <Link
          href={`/profile/${node.id}`}
          className="block w-60 rounded-2xl bg-surface p-4 shadow-sm ring-1 ring-border transition hover:shadow-md hover:ring-indigo-300"
        >
          <div className="flex items-center gap-3">
            <Avatar name={node.label} size="lg" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">
                {node.label}
              </p>
              <p className="truncate text-xs text-muted">{node.title}</p>
            </div>
          </div>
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
        </Link>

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

      {hasChildren && !isCollapsed && (
        <>
          <div className="org-stub" aria-hidden="true" />
          <div className="org-children">
            {node.children.map((child) => (
              <div key={child.id} className="org-child">
                <OrgNodeCard
                  node={child}
                  depth={depth + 1}
                  collapsed={collapsed}
                  onToggle={onToggle}
                />
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

export default function OrgChart({ roots }: { roots: OrgNode[] }) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() =>
    defaultCollapsed(roots),
  )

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
          <span className="font-semibold text-foreground">{total}</span> people ·
          click a card to open the profile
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

      <div className="overflow-x-auto rounded-2xl bg-surface p-6 shadow-sm ring-1 ring-border">
        <div className="org-forest min-w-max">
          {roots.map((root) => (
            <OrgNodeCard
              key={root.id}
              node={root}
              depth={0}
              collapsed={collapsed}
              onToggle={toggle}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
