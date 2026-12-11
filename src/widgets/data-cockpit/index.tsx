import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { Locale } from '@shared/types.ts'
import {
  chartOption,
  demoDashboard,
  normalizeDashboard,
  widgetChartData,
  type DashboardSource,
  type DashboardWidget,
} from '@shared/calc/dashboard.ts'
import { datasetFromJson, extractPath, normalizeDataset, type DatasetCell } from '@shared/calc/dataset.ts'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { WidgetProps } from '../registry.ts'
import { useMcp } from '../../lib/mcp-app.ts'
import { useECharts } from '../../lib/use-echarts.ts'
import '../../lib/echarts-cockpit.ts'

type Dict = Record<string, string>

const T: Record<Locale, Dict> = {
  en: {
    title: 'Data Cockpit',
    sample: 'Sample',
    loading: 'Loading',
    error: 'Error',
    live: 'Live',
    offlineBadge: 'Offline',
    inline: 'Inline data',
    mcpNote: 'Data via MCP tools/call',
    widgets: '{n} widgets',
    rows: '{n} rows',
    empty: 'No data to display',
    offline: 'Connect to an MCP host to load live data.',
    untitled: 'Widget',
    chart: 'Chart',
    table: 'Table',
    stat: 'Stat',
    note: 'Note',
  },
  zh: {
    title: '数据驾驶舱',
    sample: '示例',
    loading: '加载中',
    error: '错误',
    live: '实时',
    offlineBadge: '离线',
    inline: '内联数据',
    mcpNote: '数据经 MCP tools/call 获取',
    widgets: '{n} 个组件',
    rows: '{n} 行',
    empty: '暂无可显示的数据',
    offline: '连接 MCP 宿主后可加载实时数据。',
    untitled: '组件',
    chart: '图表',
    table: '表格',
    stat: '指标',
    note: '说明',
  },
}

type FetchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; data?: unknown }
  | { status: 'error'; error: string }
  | { status: 'offline' }

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function typeLabel(type: DashboardWidget['type'], d: Dict): string {
  if (type === 'chart') return d.chart
  if (type === 'table') return d.table
  if (type === 'stat') return d.stat
  return d.note
}

function extractData(result: CallToolResult, path: string | undefined): unknown {
  const structured = result.structuredContent
  if (structured) {
    return path ? extractPath(structured, path) : structured.dataset ?? structured
  }
  const first = result.content[0]
  if (first?.type === 'text') {
    try {
      return JSON.parse(first.text) as unknown
    } catch {
      return first.text
    }
  }
  return undefined
}

function statValue(widget: DashboardWidget, data: unknown): string | number {
  if (widget.value !== undefined) return widget.value
  if (typeof data === 'number' || typeof data === 'string') return data
  if (isRecord(data) && (typeof data.value === 'number' || typeof data.value === 'string')) {
    return data.value
  }
  return '—'
}

function cellText(value: DatasetCell): string {
  return value === null || value === undefined ? '—' : String(value)
}

function renderInline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, index) => {
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={index} className="font-semibold text-slate-100">
          {part.slice(2, -2)}
        </strong>
      )
    }
    return part
  })
}

function ChartCard({ widget, data, locale }: { widget: DashboardWidget; data: unknown; locale: Locale }) {
  const d = T[locale] ?? T.en
  const kind = widget.chart ?? 'line'
  const mapped = useMemo(() => widgetChartData({ ...widget, data }), [widget, data])
  const option = useMemo(
    () => chartOption(kind, mapped, widget.options, { min: widget.min, max: widget.max }),
    [kind, mapped, widget.options, widget.min, widget.max],
  )
  const { ref } = useECharts(option)
  return <div ref={ref} className="min-h-[140px] w-full flex-1" role="img" aria-label={widget.title ?? d.chart} />
}

function TableCard({ widget, data, locale }: { widget: DashboardWidget; data: unknown; locale: Locale }) {
  const d = T[locale] ?? T.en
  const input = data !== undefined ? data : widget.data
  const dataset = useMemo(() => normalizeDataset(input) ?? datasetFromJson(input), [input])

  if (!dataset || dataset.rows.length === 0) {
    return <p className="flex flex-1 items-center justify-center text-xs text-slate-500">{d.empty}</p>
  }

  const rows = dataset.rows.slice(0, 50)

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-white/8 bg-ink-950/40">
        <table className="w-full border-collapse text-left text-[11px]">
          <thead>
            <tr>
              {dataset.columns.map((column) => (
                <th
                  key={column.name}
                  scope="col"
                  className="sticky top-0 z-10 whitespace-nowrap border-b border-white/10 bg-ink-900/95 px-2 py-1.5 font-medium text-slate-400"
                >
                  {column.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={rowIndex} className="border-b border-white/5 last:border-0 odd:bg-white/[0.02] hover:bg-white/[0.04]">
                {row.map((cell, cellIndex) => (
                  <td key={cellIndex} className="whitespace-nowrap px-2 py-1 tabular-nums text-slate-300">
                    {cellText(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="shrink-0 text-right text-[10px] text-slate-500">{fill(d.rows, { n: dataset.total })}</div>
    </div>
  )
}

function MarkdownBody({ body, empty }: { body?: string; empty: string }) {
  if (!body) {
    return <p className="flex flex-1 items-center justify-center text-xs text-slate-500">{empty}</p>
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-300">
      {body.split('\n').map((line, index) => {
        const heading = /^(#{1,6})\s+(.*)$/.exec(line)
        if (heading) {
          return (
            <p key={index} className="mt-1.5 font-semibold text-slate-100 first:mt-0">
              {renderInline(heading[2])}
            </p>
          )
        }
        return (
          <span key={index} className="block min-h-[1.1em]">
            {renderInline(line)}
          </span>
        )
      })}
    </div>
  )
}

function Sparkline({ values, tone }: { values: number[]; tone: string }) {
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const step = 100 / (values.length - 1)
  const points = values
    .map((value, index) => `${(index * step).toFixed(2)},${(28 - ((value - min) / span) * 24).toFixed(2)}`)
    .join(' ')

  return (
    <svg
      viewBox="0 0 100 32"
      preserveAspectRatio="none"
      className={`h-7 w-20 shrink-0 ${tone}`}
      aria-hidden="true"
    >
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

function StatBody({ widget, data }: { widget: DashboardWidget; data: unknown }) {
  const value = statValue(widget, data)
  const delta = widget.delta
  const tone = delta === undefined ? '' : delta > 0 ? 'text-emerald-400' : delta < 0 ? 'text-rose-400' : 'text-slate-400'
  const arrow = delta === undefined ? '' : delta > 0 ? '▲' : delta < 0 ? '▼' : '■'
  const spark = widget.spark

  return (
    <div className="flex min-h-0 flex-1 flex-col justify-center gap-1">
      <div className="flex items-baseline gap-1">
        {widget.prefix ? <span className="shrink-0 text-sm text-slate-400">{widget.prefix}</span> : null}
        <span className="truncate font-mono text-2xl font-semibold tabular-nums text-white">{value}</span>
        {widget.unit ? <span className="shrink-0 text-xs text-slate-400">{widget.unit}</span> : null}
      </div>
      <div className="flex items-end justify-between gap-2">
        {delta !== undefined ? (
          <div className={`flex items-center gap-1 text-[11px] font-medium ${tone}`}>
            <span aria-hidden="true">{arrow}</span>
            <span>{Math.abs(delta)}%</span>
          </div>
        ) : (
          <span />
        )}
        {spark && spark.length >= 2 ? (
          <Sparkline values={spark} tone={delta === undefined ? 'text-brand-400/70' : delta >= 0 ? 'text-emerald-400/80' : 'text-rose-400/80'} />
        ) : null}
      </div>
    </div>
  )
}

function StatusBadge({ fetchState, d }: { fetchState: FetchState; d: Dict }) {
  if (fetchState.status === 'idle') return null

  const base = 'flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium'

  if (fetchState.status === 'loading') {
    return (
      <span className={`${base} border-white/10 bg-ink-950/60 text-slate-400`}>
        <span aria-hidden="true" className="h-2.5 w-2.5 animate-spin rounded-full border border-slate-500 border-t-transparent" />
        {d.loading}
      </span>
    )
  }
  if (fetchState.status === 'ready') {
    return (
      <span className={`${base} border-emerald-400/30 bg-emerald-500/10 text-emerald-300`}>
        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
        {d.live}
      </span>
    )
  }
  if (fetchState.status === 'offline') {
    return <span className={`${base} border-amber-400/30 bg-amber-500/10 text-amber-300`}>{d.offlineBadge}</span>
  }
  return (
    <span className={`${base} border-rose-400/30 bg-rose-500/10 text-rose-300`} title={fetchState.error}>
      {d.error}
    </span>
  )
}

function Hint({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'error' }) {
  return (
    <p
      className={`flex flex-1 items-center justify-center rounded-lg border border-dashed px-3 py-4 text-center text-[11px] leading-relaxed ${
        tone === 'error' ? 'border-rose-500/30 bg-rose-500/5 text-rose-300' : 'border-white/10 text-slate-500'
      }`}
    >
      {children}
    </p>
  )
}

function Skeleton() {
  return (
    <div aria-hidden="true" className="flex flex-1 flex-col gap-2">
      <div className="h-3 w-1/3 animate-pulse rounded bg-white/10" />
      <div className="flex-1 animate-pulse rounded bg-white/[0.06]" />
    </div>
  )
}

function CockpitCard({ widget, locale }: { widget: DashboardWidget; locale: Locale }) {
  const d = T[locale] ?? T.en
  const { connected, callTool } = useMcp()
  const sourceKey = widget.source ? JSON.stringify(widget.source) : ''
  const [fetchState, setFetchState] = useState<FetchState>(() =>
    sourceKey ? { status: connected ? 'loading' : 'offline' } : { status: 'idle' },
  )

  useEffect(() => {
    if (!sourceKey) return
    if (!connected) {
      setFetchState({ status: 'offline' })
      return
    }

    let cancelled = false
    const source = JSON.parse(sourceKey) as DashboardSource
    setFetchState({ status: 'loading' })
    callTool(source.tool, { ...(source.args ?? {}), full: true })
      .then((result) => {
        if (!cancelled) setFetchState({ status: 'ready', data: extractData(result, source.path) })
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setFetchState({ status: 'error', error: error instanceof Error ? error.message : String(error) })
        }
      })

    return () => {
      cancelled = true
    }
  }, [sourceKey, connected, callTool])

  const fetched = fetchState.status === 'ready' ? fetchState.data : undefined
  const data = fetched !== undefined && fetched !== null ? fetched : widget.data
  const hasData = data !== undefined && data !== null
  const needsData = widget.type === 'chart' || widget.type === 'table'
  const errorText = fetchState.status === 'error' ? fetchState.error : ''

  let body: ReactNode
  if (fetchState.status === 'loading' && !hasData) {
    body = <Skeleton />
  } else if (fetchState.status === 'offline' && !hasData) {
    body = <Hint>{d.offline}</Hint>
  } else if (fetchState.status === 'error' && !hasData) {
    body = <Hint tone="error">{errorText || d.error}</Hint>
  } else if (needsData && !hasData) {
    body = <Hint>{d.empty}</Hint>
  } else if (widget.type === 'chart') {
    body = <ChartCard widget={widget} data={data} locale={locale} />
  } else if (widget.type === 'table') {
    body = <TableCard widget={widget} data={data} locale={locale} />
  } else if (widget.type === 'markdown') {
    body = <MarkdownBody body={widget.body} empty={d.empty} />
  } else {
    body = <StatBody widget={widget} data={data} />
  }

  return (
    <section
      aria-label={widget.title ?? typeLabel(widget.type, d)}
      aria-busy={fetchState.status === 'loading'}
      className="relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-white/10 bg-ink-900/50 p-3 transition-colors hover:border-white/20"
      style={{
        gridColumn: `${widget.x + 1} / span ${widget.w}`,
        gridRow: `${widget.y + 1} / span ${widget.h}`,
      }}
    >
      <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-brand-400/50 via-accent-400/25 to-transparent" />
      <header className="flex shrink-0 items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="truncate text-xs font-semibold text-slate-100">{widget.title ?? typeLabel(widget.type, d)}</h4>
          {widget.subtitle ? <p className="truncate text-[11px] text-slate-500">{widget.subtitle}</p> : null}
        </div>
        <StatusBadge fetchState={fetchState} d={d} />
      </header>
      <div className="mt-2 flex min-h-0 flex-1 flex-col">{body}</div>
    </section>
  )
}

export default function DataCockpitWidget({ locale, initial }: WidgetProps) {
  const d = T[locale] ?? T.en
  const resolved = useMemo(() => {
    const hasSpec = ['dashboard', 'widgets', 'items', 'panels', 'spec'].some((key) => key in initial)
    return hasSpec
      ? { dashboard: normalizeDashboard(initial), isDemo: false }
      : { dashboard: demoDashboard(locale), isDemo: true }
  }, [initial, locale])

  const { dashboard, isDemo } = resolved
  const title = dashboard.title ?? d.title
  const hasSource = dashboard.widgets.some((widget) => widget.source !== undefined)
  const note = hasSource ? d.mcpNote : d.inline

  return (
    <div className="card-surface relative overflow-hidden rounded-2xl border border-white/10 shadow-[0_22px_60px_-24px_rgba(0,0,0,0.95)]">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-brand-400/70 to-transparent" />

      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/8 bg-white/[0.04] px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-brand-500/30 to-accent-400/20 text-sm">
              🛰️
            </span>
            <h3 className="truncate text-sm font-semibold tracking-tight text-white">{title}</h3>
            {isDemo ? (
              <span className="rounded-full border border-brand-400/30 bg-brand-500/10 px-2 py-0.5 text-[10px] font-medium text-brand-300">
                {d.sample}
              </span>
            ) : null}
          </div>
          {dashboard.subtitle ? <p className="mt-1 text-xs leading-relaxed text-slate-400">{dashboard.subtitle}</p> : null}
        </div>
      </div>

      {dashboard.widgets.length === 0 ? (
        <div className="grid place-items-center px-4 py-12 text-xs text-slate-500">{d.empty}</div>
      ) : (
        <div className="overflow-x-auto p-3" tabIndex={0} role="group" aria-label={title}>
          <div
            className="grid"
            style={{
              gridTemplateColumns: `repeat(${dashboard.cols}, minmax(0, 1fr))`,
              gridAutoRows: `${dashboard.rowHeight}px`,
              gap: `${dashboard.gap}px`,
              minWidth: `${dashboard.cols * 64}px`,
            }}
          >
            {dashboard.widgets.map((widget) => (
              <CockpitCard key={widget.id} widget={widget} locale={locale} />
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-3 border-t border-white/8 bg-white/[0.03] px-4 py-2 text-[11px] text-slate-400">
        <span className="min-w-0 truncate">
          {fill(d.widgets, { n: dashboard.widgets.length })} · {note}
        </span>
      </div>
    </div>
  )
}
