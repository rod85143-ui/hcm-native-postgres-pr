"use client"

/**
 * Interactive SVG chart primitives for the HCM dashboard.
 *
 * Zero chart dependencies — three fully client-side components with hover
 * crosshairs, tooltips, and legends. Every chart is keyboard-accessible via
 * the table below it (visually hidden from sighted users) and exposes
 * role="img" labels.
 */

import { useRef, useState } from "react"
import { cn } from "@/lib/cn"

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

const fmtDay = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })

/* ------------------------------------------------------------------ */
/* TrendLineChart — attendance rate over time with a dashed target      */
/* ------------------------------------------------------------------ */

export interface TrendPoint {
  date: string
  rate: number
}

export function TrendLineChart({
  data,
  target = 90,
  height = 240,
  ariaLabel,
}: {
  data: TrendPoint[]
  target?: number
  height?: number
  ariaLabel?: string
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<number | null>(null)

  const W = 640
  const H = height
  const P = { top: 18, right: 18, bottom: 34, left: 46 }
  const iw = W - P.left - P.right
  const ih = H - P.top - P.bottom

  if (data.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-muted">
        No attendance records to chart yet.
      </p>
    )
  }

  const values = data.map((d) => d.rate)
  const yMax = 100
  const yMin = Math.max(0, Math.floor((Math.min(...values, target) - 6) / 5) * 5)
  const x = (i: number) =>
    data.length === 1 ? P.left + iw / 2 : P.left + (i / (data.length - 1)) * iw
  const y = (v: number) => P.top + ih - ((v - yMin) / (yMax - yMin)) * ih

  const line = data.map((d, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(d.rate)}`).join(" ")
  const area = `${line} L${x(data.length - 1)},${P.top + ih} L${x(0)},${P.top + ih} Z`

  const gridValues = [100, 90, 80, 70, 60].filter((v) => v <= yMax && v >= yMin)

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const rel = ((e.clientX - rect.left) / rect.width) * W
    let best = 0
    let bestDist = Infinity
    for (let i = 0; i < data.length; i++) {
      const d = Math.abs(x(i) - rel)
      if (d < bestDist) {
        bestDist = d
        best = i
      }
    }
    setHover(best)
  }

  const hovered = hover != null ? data[hover] : null
  const tipLeft = hover != null ? (x(hover) / W) * 100 : 0

  return (
    <div ref={wrapRef} className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full touch-none"
        role="img"
        aria-label={
          ariaLabel ??
          `Attendance rate trend: ${data
            .map((d) => `${fmtDay(d.date)} ${d.rate}%`)
            .join(", ")}`
        }
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#6366f1" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#6366f1" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Grid */}
        {gridValues.map((v) => (
          <g key={v}>
            <line
              x1={P.left}
              x2={W - P.right}
              y1={y(v)}
              y2={y(v)}
              stroke="#e2e8f0"
              strokeWidth="1"
            />
            <text
              x={P.left - 8}
              y={y(v) + 4}
              textAnchor="end"
              fontSize="11"
              fill="#94a3b8"
            >
              {v}%
            </text>
          </g>
        ))}

        {/* Target line */}
        <line
          x1={P.left}
          x2={W - P.right}
          y1={y(target)}
          y2={y(target)}
          stroke="#10b981"
          strokeWidth="1.5"
          strokeDasharray="6 5"
        />
        <text
          x={W - P.right}
          y={y(target) - 6}
          textAnchor="end"
          fontSize="11"
          fill="#059669"
          fontWeight="600"
        >
          Target {target}%
        </text>

        {/* Area + line */}
        <path d={area} fill="url(#trendFill)" />
        <path d={line} fill="none" stroke="#4f46e5" strokeWidth="2.5" strokeLinecap="round" />

        {/* X labels (max 10 → every point) */}
        {data.map((d, i) => (
          <text
            key={d.date}
            x={x(i)}
            y={H - 10}
            textAnchor="middle"
            fontSize="11"
            fill={hover === i ? "#4f46e5" : "#94a3b8"}
            fontWeight={hover === i ? 600 : 400}
          >
            {fmtDay(d.date)}
          </text>
        ))}

        {/* Points */}
        {data.map((d, i) => (
          <circle
            key={`p-${d.date}`}
            cx={x(i)}
            cy={y(d.rate)}
            r={hover === i ? 5.5 : 3}
            fill="#4f46e5"
            stroke="#fff"
            strokeWidth="2"
          />
        ))}

        {/* Hover crosshair */}
        {hover != null && (
          <line
            x1={x(hover)}
            x2={x(hover)}
            y1={P.top}
            y2={P.top + ih}
            stroke="#c7d2fe"
            strokeWidth="1.5"
          />
        )}
      </svg>

      {/* Tooltip */}
      {hovered && (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-lg bg-slate-900 px-3 py-2 text-white shadow-lg"
          style={{
            left: `${Math.min(88, Math.max(12, tipLeft))}%`,
            top: 8,
          }}
        >
          <p className="text-[11px] font-medium text-slate-300">{fmtDay(hovered.date)}</p>
          <p className="text-sm font-semibold">
            {hovered.rate}% attendance
          </p>
          <p className="text-[11px] text-slate-300">
            {hovered.rate >= target
              ? `${(hovered.rate - target).toFixed(1)} pts above target`
              : `${(target - hovered.rate).toFixed(1)} pts below target`}
          </p>
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* DepartmentBarChart — horizontal headcount bars                      */
/* ------------------------------------------------------------------ */

export function DepartmentBarChart({
  data,
  ariaLabel,
}: {
  data: { label: string; value: number }[]
  ariaLabel?: string
}) {
  const [hover, setHover] = useState<number | null>(null)
  const max = Math.max(1, ...data.map((d) => d.value))
  const total = data.reduce((s, d) => s + d.value, 0)

  if (data.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-muted">
        No department data to chart yet.
      </p>
    )
  }

  return (
    <div
      role="img"
      aria-label={
        ariaLabel ??
        `Headcount by department: ${data.map((d) => `${d.label} ${d.value}`).join(", ")}`
      }
      className="space-y-3"
    >
      {data.map((d, i) => (
        <button
          key={d.label}
          type="button"
          className="block w-full text-left"
          onMouseEnter={() => setHover(i)}
          onMouseLeave={() => setHover(null)}
          onFocus={() => setHover(i)}
          onBlur={() => setHover(null)}
          aria-label={`${d.label}: ${d.value} employees`}
        >
          <div className="flex items-baseline justify-between gap-2">
            <span
              className={cn(
                "truncate text-sm",
                hover === i ? "font-semibold text-indigo-700" : "text-slate-600",
              )}
            >
              {d.label}
            </span>
            <span
              className={cn(
                "shrink-0 text-xs tabular-nums",
                hover === i ? "font-semibold text-indigo-700" : "text-muted",
              )}
            >
              {d.value} {hover === i && total > 0 && `· ${Math.round((d.value / total) * 100)}%`}
            </span>
          </div>
          <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className={cn(
                "h-full rounded-full transition-all duration-300",
                hover === i ? "bg-indigo-600" : "bg-indigo-400",
              )}
              style={{ width: `${(d.value / max) * 100}%` }}
            />
          </div>
        </button>
      ))}
    </div>
  )
}

export interface AttendanceFlagRecord {
  work_date: string
  minutes_worked: number | null
  status: string | null
}

const ATTENDANCE_FLAGS = [
  { key: "present", label: "Present", color: "#3b82f6" },
  { key: "late", label: "Late", color: "#f59e0b" },
  { key: "early", label: "Early", color: "#eab308" },
  { key: "half_day", label: "HalfDay", color: "#f97316" },
  { key: "absent", label: "Absent", color: "#ef4444" },
  { key: "short_day", label: "Short Day", color: "#d97706" },
  { key: "absent_for_short_time", label: "Absent For Short Time", color: "#fb7185" },
  { key: "on_leave", label: "Leave", color: "#8b5cf6" },
  { key: "scheduled", label: "Sch Days", color: "#94a3b8" },
  { key: "remote", label: "Remote", color: "#06b6d4" },
]

const FLAG_ALIASES: Record<string, string> = {
  halfday: "half_day",
  absent_short_time: "absent_for_short_time",
  leave: "on_leave",
  sch_day: "scheduled",
  non_working: "scheduled",
}

const WORKED_FLAGS = new Set(["present", "remote", "late", "early", "short_day", "half_day"])
const WORKED_HOUR_TICKS = [0, 83, 166, 250, 333, 416, 500, 583, 666, 750]
const flagKey = (status: string | null | undefined) => {
  const raw = status?.toLowerCase() ?? ""
  return FLAG_ALIASES[raw] ?? raw
}

export function AttendanceFlagChart({
  records,
  startDate,
  endDate,
  metric,
}: {
  records: AttendanceFlagRecord[]
  startDate: string
  endDate: string
  metric: "hours" | "days"
}) {
  const [hover, setHover] = useState<number | null>(null)
  const start = new Date(`${startDate}T00:00:00Z`)
  const end = new Date(`${endDate}T00:00:00Z`)
  const days: { date: string; record?: AttendanceFlagRecord }[] = []
  const recordsByDate = new Map(records.map((record) => [record.work_date, record]))

  for (let date = start; date <= end; date = new Date(date.getTime() + 86_400_000)) {
    const isoDate = date.toISOString().slice(0, 10)
    days.push({ date: isoDate, record: recordsByDate.get(isoDate) })
  }

  if (!days.some((day) => day.record)) {
    return (
      <div className="rounded-xl bg-slate-50 px-4 py-10 text-center text-sm text-muted">
        No attendance records for this employee and period.
      </div>
    )
  }

  const W = 1040
  const H = 360
  const P = { top: 18, right: 18, bottom: 42, left: 62 }
  const plotWidth = W - P.left - P.right
  const plotHeight = H - P.top - P.bottom
  const yMax = metric === "hours" ? 750 : 1
  const ticks = metric === "hours"
    ? WORKED_HOUR_TICKS
    : [0, 0.2, 0.4, 0.6, 0.8, 1]
  const y = (value: number) => P.top + plotHeight - (value / yMax) * plotHeight
  const bandWidth = plotWidth / days.length
  const barWidth = Math.min(20, bandWidth * 0.7)
  const hoveredDay = hover == null ? null : days[hover]
  const hoveredRecord = hoveredDay?.record
  const tooltipLeft = hover == null
    ? 0
    : ((P.left + (hover + 0.5) * bandWidth) / W) * 100

  const valueFor = (record?: AttendanceFlagRecord) => {
    if (!record) return 0
    if (metric === "days") {
      const key = flagKey(record.status)
      if (key === "half_day") return 0.5
      return WORKED_FLAGS.has(key) ? 1 : 0
    }
    return Math.max(0, Math.min(record.minutes_worked ?? 0, yMax))
  }
  const colorFor = (status: string | null | undefined) => {
    return ATTENDANCE_FLAGS.find((flag) => flag.key === flagKey(status))?.color ?? "#94a3b8"
  }
  const labelFor = (status: string | null | undefined) => {
    return ATTENDANCE_FLAGS.find((flag) => flag.key === flagKey(status))?.label ?? "No record"
  }
  const fmtTime = (minutes: number) =>
    `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`

  return (
    <div className="relative">
      <ul className="mb-4 flex flex-wrap gap-x-4 gap-y-2" aria-label="Attendance status legend">
        {ATTENDANCE_FLAGS.map((flag) => (
          <li key={flag.key} className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
            <span className="h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: flag.color }} />
            {flag.label}
          </li>
        ))}
      </ul>

      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="min-w-[760px] w-full"
          role="img"
          aria-label={`Attendance ${metric === "hours" ? "worked hours" : "days"} from ${fmtDay(startDate)} to ${fmtDay(endDate)}`}
          onMouseLeave={() => setHover(null)}
        >
          {ticks.map((tick) => {
            const yPosition = y(tick)
            return (
              <g key={tick}>
                <line
                  x1={P.left}
                  x2={W - P.right}
                  y1={yPosition}
                  y2={yPosition}
                  stroke="#e2e6ec"
                  strokeWidth="1"
                />
                <text
                  x={P.left - 10}
                  y={yPosition + 4}
                  textAnchor="end"
                  fontSize="11"
                  fill="#64748b"
                >
                  {metric === "hours" ? fmtTime(tick) : tick.toFixed(1)}
                </text>
              </g>
            )
          })}

          {days.map((day, index) => {
            const value = valueFor(day.record)
            const barHeight = (value / yMax) * plotHeight
            const xPosition = P.left + index * bandWidth + (bandWidth - barWidth) / 2
            const flagLabel = labelFor(day.record?.status)
            const valueLabel = metric === "hours"
              ? fmtTime(day.record?.minutes_worked ?? 0)
              : value.toFixed(1)
            const label = `${fmtDay(day.date)} · ${flagLabel} · ${valueLabel}${metric === "hours" ? " worked" : " days"}`
            return (
              <g key={day.date}>
                <rect
                  x={xPosition}
                  y={y(value)}
                  width={barWidth}
                  height={Math.max(barHeight, 1)}
                  rx="3"
                  fill={colorFor(day.record?.status)}
                  opacity={hover === index ? 1 : 0.86}
                  tabIndex={0}
                  aria-label={label}
                  onMouseEnter={() => setHover(index)}
                  onFocus={() => setHover(index)}
                  onBlur={() => setHover(null)}
                />
                {(index % 2 === 0 || index === days.length - 1) && (
                  <text
                    x={P.left + (index + 0.5) * bandWidth}
                    y={H - 12}
                    textAnchor="middle"
                    fontSize="10"
                    fill="#64748b"
                  >
                    {fmtDay(day.date)}
                  </text>
                )}
              </g>
            )
          })}
        </svg>
      </div>

      {hoveredDay && (
        <div
          className="pointer-events-none absolute z-10 rounded-lg bg-slate-900 px-3 py-2 text-white shadow-lg"
          style={{ left: `${Math.min(86, Math.max(14, tooltipLeft))}%`, top: 48 }}
          aria-live="polite"
        >
          <p className="text-[11px] font-medium text-slate-300">{fmtDay(hoveredDay.date)}</p>
          <p className="text-sm font-semibold">
            {hoveredRecord ? labelFor(hoveredRecord.status) : "No attendance record"}
          </p>
          {hoveredRecord && (
            <p className="text-[11px] text-slate-300">
              {metric === "hours"
                ? `${fmtTime(hoveredRecord.minutes_worked ?? 0)} worked`
                : `${valueFor(hoveredRecord).toFixed(1)} attendance day`}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* StatusDonutChart — attendance status mix                            */
/* ------------------------------------------------------------------ */

const STATUS_LABELS: Record<string, string> = {
  present: "Present",
  remote: "Remote",
  late: "Late",
  absent: "Absent",
  on_leave: "On leave",
}


export function StatusDonutChart({
  data,
  centerLabel,
  centerValue,
}: {
  data: { label: string; value: number; color: string }[]
  centerLabel?: string
  centerValue?: string | number
}) {
  const [hover, setHover] = useState<number | null>(null)

  const validData = data.filter(
    (d) => Number.isFinite(d.value) && d.value > 0
  )

  const total = validData.reduce((sum, d) => sum + d.value, 0)

  if (total === 0) {
    return (
      <p className="py-10 text-center text-sm text-muted">
        No attendance records to chart yet.
      </p>
    )
  }

  const R = 15.9155
  const CIRCUMFERENCE = 100
  const GAP = 0.8

  let cumulative = 0

  const segments = validData.map((d) => {
    const percentage = (d.value / total) * 100

    const segment = {
      ...d,
      pct: percentage,
      offset: -cumulative,
      dashLength: Math.max(0, percentage - GAP),
    }

    cumulative += percentage

    return segment
  })

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center sm:gap-6">

      {/* Donut Chart */}
      <div className="relative h-44 w-44 shrink-0">
        <svg
          viewBox="0 0 42 42"
          className="h-full w-full"
          role="img"
          aria-label={`Attendance status distribution: ${segments
            .map((s) => `${s.label}: ${s.value}`)
            .join(", ")}`}
        >
          {/* Background ring */}
          <circle
            cx="21"
            cy="21"
            r={R}
            fill="none"
            stroke="#f1f5f9"
            strokeWidth="5.5"
          />

          {/* Status segments */}
          {segments.map((s, i) => (
            <circle
              key={s.label}
              cx="21"
              cy="21"
              r={R}
              fill="none"
              stroke={s.color}
              strokeDasharray={`${s.dashLength} ${
                CIRCUMFERENCE - s.dashLength
              }`}
              strokeDashoffset={s.offset}
              strokeWidth={hover === i ? 6.5 : 5.5}
              strokeLinecap="butt"
              className="transition-all duration-200"
              transform="rotate(-90 21 21)"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
            />
          ))}
        </svg>

        {/* Center information */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">

          {hover !== null ? (
            <>
              <span className="text-2xl font-semibold tabular-nums text-foreground">
                {Math.round(segments[hover].pct)}%
              </span>

              <span className="text-[11px] text-muted">
                {STATUS_LABELS[segments[hover].label] ??
                  segments[hover].label}
              </span>
            </>
          ) : (
            <>
              <span className="text-2xl font-semibold tabular-nums text-foreground">
                {centerValue ?? total}
              </span>

              <span className="text-[11px] text-muted">
                {centerLabel ?? "records"}
              </span>
            </>
          )}

        </div>
      </div>

      {/* Status Legend */}
      <ul className="w-full min-w-0 space-y-2">
        {segments.map((s, i) => (
          <li key={s.label}>
            <button
              type="button"
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 transition",
                hover === i
                  ? "bg-slate-50"
                  : "hover:bg-slate-50"
              )}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              aria-label={`${s.label}: ${s.value}, ${Math.round(
                s.pct
              )}%`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: s.color }}
                  aria-hidden="true"
                />

                <span className="truncate text-sm text-slate-600">
                  {STATUS_LABELS[s.label] ?? s.label}
                </span>
              </span>

              <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">
                {s.value}

                <span className="ml-1.5 text-xs font-normal text-muted">
                  {Math.round(s.pct)}%
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>

    </div>
  )
}
