/**
 * Dashboard spec normalization and chart option assembly (pure, shared by the
 * cockpit widget and the MCP server). The host or agent decides *what* to show
 * and *where* (grid cells); data is either inline or pulled at runtime by the
 * widget through MCP `tools/call`, keyed by `widget.source`.
 */

import type { EChartsOption } from './echarts.ts'
import {
  datasetFromJson,
  mapDataset,
  normalizeDataset,
  type ChartDataKind,
  type ChartMapping,
  type Dataset,
  type MappedData,
} from './dataset.ts'

export const DASHBOARD_CHART_KINDS = [
  'line',
  'area',
  'bar',
  'scatter',
  'pie',
  'donut',
  'radar',
  'heatmap',
  'gauge',
  'funnel',
  'sankey',
  'treemap',
  'candlestick',
  'graph',
  'tree',
  'sunburst',
  'boxplot',
  'parallel',
] as const

export type DashboardChartKind = (typeof DASHBOARD_CHART_KINDS)[number]

export const DASHBOARD_WIDGET_TYPES = ['chart', 'stat', 'table', 'markdown'] as const
export type DashboardWidgetType = (typeof DASHBOARD_WIDGET_TYPES)[number]

export const MAX_DASHBOARD_WIDGETS = 24
export const MAX_DASHBOARD_COLS = 24

export interface DashboardSource {
  /** MCP tool the widget calls through the host (`tools/call`) to fetch data. */
  tool: string
  args?: Record<string, unknown>
  /** Optional path into the tool's structuredContent, e.g. `data.items`. */
  path?: string
}

export interface DashboardWidget {
  id: string
  type: DashboardWidgetType
  chart?: DashboardChartKind
  title?: string
  subtitle?: string
  x: number
  y: number
  w: number
  h: number
  value?: string | number
  delta?: number
  spark?: number[]
  prefix?: string
  unit?: string
  min?: number
  max?: number
  body?: string
  data?: unknown
  source?: DashboardSource
  map?: ChartMapping
  options?: Record<string, unknown>
}

export interface Dashboard {
  title?: string
  subtitle?: string
  cols: number
  rowHeight: number
  gap: number
  widgets: DashboardWidget[]
}

const CHART_ALIASES: Record<string, DashboardChartKind> = {
  column: 'bar',
  columns: 'bar',
  horizontalbar: 'bar',
  doughnut: 'donut',
  piechart: 'pie',
  areachart: 'area',
  linechart: 'line',
  barchart: 'bar',
  scatterplot: 'scatter',
  effectscatter: 'scatter',
  heat: 'heatmap',
  candles: 'candlestick',
  kpi: 'line',
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  if (isRecord(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    try {
      const parsed: unknown = JSON.parse(value)
      return isRecord(parsed) ? parsed : undefined
    } catch {
      return undefined
    }
  }
  return undefined
}

function asArray(value: unknown): unknown[] | undefined {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    try {
      const parsed: unknown = JSON.parse(value)
      return Array.isArray(parsed) ? parsed : undefined
    } catch {
      return undefined
    }
  }
  return undefined
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function normalizeSpark(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined
  const points = value
    .map((entry) => num(entry))
    .filter((entry): entry is number => entry !== undefined)
  return points.length >= 2 ? points.slice(-48) : undefined
}

function num(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  return Number.isFinite(n) ? n : undefined
}

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed.slice(0, max)
}

function normalizeChartKind(value: unknown): DashboardChartKind | undefined {
  if (typeof value !== 'string') return undefined
  const key = value.trim().toLowerCase().replace(/[\s_-]+/g, '')
  if ((DASHBOARD_CHART_KINDS as readonly string[]).includes(key)) return key as DashboardChartKind
  return CHART_ALIASES[key]
}

function normalizeType(raw: Record<string, unknown>): DashboardWidgetType {
  if (typeof raw.type === 'string') {
    const type = raw.type.trim().toLowerCase()
    if ((DASHBOARD_WIDGET_TYPES as readonly string[]).includes(type)) return type as DashboardWidgetType
  }
  if (raw.chart !== undefined) return 'chart'
  if (raw.rows !== undefined || raw.columns !== undefined || raw.dataset !== undefined) return 'table'
  if (raw.body !== undefined || raw.text !== undefined || raw.markdown !== undefined) return 'markdown'
  if (raw.value !== undefined) return 'stat'
  return 'chart'
}

function normalizeSource(raw: unknown): DashboardSource | undefined {
  const object = asObject(raw)
  if (!object) return undefined
  const tool = text(object.tool ?? object.name ?? object.call, 120)
  if (!tool) return undefined
  const args = asObject(object.args ?? object.arguments ?? object.params)
  const path = text(object.path, 200)
  return { tool, ...(args ? { args } : {}), ...(path ? { path } : {}) }
}

function normalizeMapping(raw: unknown): ChartMapping | undefined {
  const object = asObject(raw)
  if (!object) return undefined
  const mapping: ChartMapping = {}
  const single = ['category', 'x', 'y', 'size', 'series', 'source', 'target', 'open', 'high', 'low', 'close'] as const
  for (const key of single) {
    const value = text(object[key], 120)
    if (value) mapping[key] = value
  }
  const value = object.value
  if (typeof value === 'string') mapping.value = value
  else if (Array.isArray(value)) {
    const names = value.map((item) => text(item, 120)).filter((item): item is string => item !== undefined)
    if (names.length > 0) mapping.value = names
  }
  return Object.keys(mapping).length > 0 ? mapping : undefined
}

function defaultSize(type: DashboardWidgetType, chart: DashboardChartKind | undefined): { w: number; h: number } {
  if (type === 'stat') return { w: 3, h: 2 }
  if (type === 'table') return { w: 6, h: 5 }
  if (type === 'markdown') return { w: 6, h: 3 }
  if (chart === 'gauge') return { w: 3, h: 4 }
  if (chart === 'heatmap' || chart === 'sankey' || chart === 'radar' || chart === 'graph' || chart === 'tree' || chart === 'sunburst' || chart === 'parallel') {
    return { w: 6, h: 5 }
  }
  return { w: 6, h: 4 }
}

/**
 * Normalizes a dashboard spec from tool input, query params or a JSON string.
 * Missing positions are packed left-to-right, then clamped to the grid.
 */
export function normalizeDashboard(input: unknown): Dashboard {
  const root = asObject(input) ?? {}
  const nested = asObject(root.spec ?? root.dashboard ?? root.layout)
  const source = nested && !('widgets' in root) && !('items' in root) ? { ...root, ...nested } : root
  const layout = asObject(source.layout) ?? {}

  const cols = clamp(Math.round(num(source.cols ?? layout.cols) ?? 12), 1, MAX_DASHBOARD_COLS)
  const rowHeight = clamp(Math.round(num(source.rowHeight ?? layout.rowHeight) ?? 88), 32, 240)
  const gap = clamp(Math.round(num(source.gap ?? layout.gap) ?? 12), 0, 40)
  const rawWidgets = asArray(source.widgets ?? source.items ?? source.panels) ?? []

  const widgets: DashboardWidget[] = []
  const usedIds = new Set<string>()
  let cursorX = 0
  let cursorY = 0
  let cursorRowHeight = 0

  for (const [index, raw] of rawWidgets.slice(0, MAX_DASHBOARD_WIDGETS).entries()) {
    const object = asObject(raw)
    if (!object) continue

    const type = normalizeType(object)
    const chart = type === 'chart' ? normalizeChartKind(object.chart ?? object.kind ?? object.seriesType) ?? 'line' : undefined
    const fallback = defaultSize(type, chart)
    let w = clamp(Math.round(num(object.w ?? object.width ?? object.colSpan ?? object.span) ?? fallback.w), 1, cols)
    const h = clamp(Math.round(num(object.h ?? object.height ?? object.rowSpan) ?? fallback.h), 1, 40)

    const explicitX = num(object.x ?? object.col)
    const explicitY = num(object.y ?? object.row)
    let x: number
    let y: number

    if (explicitX !== undefined && explicitY !== undefined) {
      x = clamp(Math.round(explicitX), 0, cols - 1)
      y = clamp(Math.round(explicitY), 0, 200)
    } else {
      if (cursorX + w > cols) {
        cursorX = 0
        cursorY += cursorRowHeight
        cursorRowHeight = 0
      }
      x = cursorX
      y = cursorY
      cursorX += w
      cursorRowHeight = Math.max(cursorRowHeight, h)
    }

    if (x + w > cols) w = Math.max(1, cols - x)

    let id = text(object.id, 60) ?? `w${index + 1}`
    if (usedIds.has(id)) {
      let suffix = 2
      while (usedIds.has(`${id}-${suffix}`)) suffix++
      id = `${id}-${suffix}`
    }
    usedIds.add(id)

    const source = normalizeSource(object.source ?? object.dataSource ?? object.fetch)
    const mapping = normalizeMapping(object.map ?? object.mapping ?? object.columnsMap)
    const options = asObject(object.options ?? object.option)
    const data = object.data ?? object.dataset ?? (object.rows !== undefined || object.columns !== undefined ? object : undefined)
    const body = text(object.body ?? object.text ?? object.markdown, 4000)

    widgets.push({
      id,
      type,
      ...(chart ? { chart } : {}),
      ...(text(object.title ?? object.label ?? object.name, 80) ? { title: text(object.title ?? object.label ?? object.name, 80) } : {}),
      ...(text(object.subtitle ?? object.description, 160) ? { subtitle: text(object.subtitle ?? object.description, 160) } : {}),
      x,
      y,
      w,
      h,
      ...(object.value !== undefined && (typeof object.value === 'string' || typeof object.value === 'number') ? { value: object.value } : {}),
      ...(num(object.delta) !== undefined ? { delta: num(object.delta) } : {}),
      ...(normalizeSpark(object.spark) ? { spark: normalizeSpark(object.spark) } : {}),
      ...(text(object.prefix, 12) ? { prefix: text(object.prefix, 12) } : {}),
      ...(text(object.unit, 16) ? { unit: text(object.unit, 16) } : {}),
      ...(num(object.min) !== undefined ? { min: num(object.min) } : {}),
      ...(num(object.max) !== undefined ? { max: num(object.max) } : {}),
      ...(body ? { body } : {}),
      ...(data !== undefined ? { data } : {}),
      ...(source ? { source } : {}),
      ...(mapping ? { map: mapping } : {}),
      ...(options ? { options } : {}),
    })
  }

  return {
    ...(text(source.title, 80) ? { title: text(source.title, 80) } : {}),
    ...(text(source.subtitle ?? source.description, 160) ? { subtitle: text(source.subtitle ?? source.description, 160) } : {}),
    cols,
    rowHeight,
    gap,
    widgets,
  }
}

export function dashboardSummary(dashboard: Dashboard): string {
  const charts = dashboard.widgets.filter((widget) => widget.type === 'chart').length
  const stats = dashboard.widgets.filter((widget) => widget.type === 'stat').length
  const tables = dashboard.widgets.filter((widget) => widget.type === 'table').length
  const parts: string[] = []
  if (charts > 0) parts.push(`${charts} chart${charts === 1 ? '' : 's'}`)
  if (stats > 0) parts.push(`${stats} KPI${stats === 1 ? '' : 's'}`)
  if (tables > 0) parts.push(`${tables} table${tables === 1 ? '' : 's'}`)
  const title = dashboard.title ? `“${dashboard.title}”` : 'Dashboard'
  return `${title}: ${dashboard.widgets.length} widget${dashboard.widgets.length === 1 ? '' : 's'}${parts.length > 0 ? ` (${parts.join(', ')})` : ''} on a ${dashboard.cols}-column grid.`
}

// ---------------------------------------------------------------------------
// Inline / pre-shaped data
// ---------------------------------------------------------------------------

function dataKind(kind: DashboardChartKind): ChartDataKind {
  switch (kind) {
    case 'pie':
    case 'donut':
    case 'gauge':
    case 'funnel':
    case 'treemap':
    case 'sunburst':
      return 'pie'
    case 'scatter':
      return 'scatter'
    case 'heatmap':
      return 'heat'
    case 'radar':
      return 'radar'
    case 'sankey':
    case 'graph':
      return 'sankey'
    case 'candlestick':
      return 'ohlc'
    case 'boxplot':
      return 'box'
    case 'parallel':
      return 'parallel'
    default:
      return kind === 'area' ? 'area' : 'line'
  }
}

function numbers(values: unknown): (number | null)[] {
  if (!Array.isArray(values)) return []
  return values.map((value) => {
    const n = num(value)
    return n === undefined ? null : n
  })
}

function emptyMapped(kind: DashboardChartKind): MappedData {
  if (kind === 'pie' || kind === 'donut' || kind === 'gauge' || kind === 'funnel' || kind === 'treemap') return { kind: 'items', items: [] }
  if (kind === 'scatter') return { kind: 'points', series: [] }
  if (kind === 'heatmap') return { kind: 'heat', x: [], y: [], values: [] }
  if (kind === 'sankey' || kind === 'graph') return { kind: 'sankey', nodes: [], links: [] }
  if (kind === 'candlestick') return { kind: 'ohlc', categories: [], candles: [] }
  if (kind === 'radar') return { kind: 'radar', indicators: [], series: [] }
  if (kind === 'boxplot') return { kind: 'box', categories: [], rows: [] }
  if (kind === 'parallel') return { kind: 'parallel', indicators: [], rows: [] }
  if (kind === 'tree' || kind === 'sunburst') return { kind: 'raw', value: [] }
  return { kind: 'xy', categories: [], series: [] }
}

/** Converts pre-shaped JSON (`{ categories, series }`, `{ items }`, …) into MappedData. */
export function mappedFromData(kind: DashboardChartKind, data: unknown): MappedData {
  const object = asObject(data)

  if (Array.isArray(data)) {
    const dataset = datasetFromJson(data)
    return dataset ? mapDataset(dataKind(kind), dataset) : emptyMapped(kind)
  }
  if (!object) return emptyMapped(kind)

  const dataset = normalizeDataset(object)
  if (dataset) return mapDataset(dataKind(kind), dataset)

  switch (kind) {
    case 'pie':
    case 'donut':
    case 'gauge':
    case 'funnel':
    case 'treemap':
    case 'sunburst': {
      const rawItems = asArray(object.items ?? object.data)
      const items = rawItems
        ?.map((item) => {
          if (!isRecord(item)) return undefined
          const name = text(item.name ?? item.label, 60) ?? ''
          const value = num(item.value)
          return value === undefined ? undefined : { name, value }
        })
        .filter((item): item is { name: string; value: number } => item !== undefined)
      if (items && items.length > 0) return { kind: 'items', items }
      const value = num(object.value)
      if (value !== undefined) return { kind: 'items', items: [{ name: text(object.name, 60) ?? 'Value', value }] }
      return emptyMapped(kind)
    }
    case 'scatter': {
      const rawPoints = asArray(object.points)
      if (rawPoints) {
        const points = rawPoints
          .map((point) => (Array.isArray(point) ? [num(point[0]), num(point[1])] : undefined))
          .filter((point): point is number[] => point !== undefined && point[0] !== undefined && point[1] !== undefined)
        return { kind: 'points', series: [{ name: text(object.name, 60) ?? 'Series', data: points }] }
      }
      const rawSeries = asArray(object.series)
      const series = rawSeries
        ?.map((item) => {
          if (!isRecord(item)) return undefined
          const points = asArray(item.data)
          if (!points) return undefined
          return {
            name: text(item.name, 60) ?? 'Series',
            data: points
              .map((point) => (Array.isArray(point) ? [num(point[0]), num(point[1])] : undefined))
              .filter((point): point is number[] => point !== undefined && point[0] !== undefined && point[1] !== undefined),
          }
        })
        .filter((item): item is { name: string; data: number[][] } => item !== undefined)
      return series && series.length > 0 ? { kind: 'points', series } : emptyMapped(kind)
    }
    case 'heatmap': {
      const x = (asArray(object.x) ?? []).map((value) => String(value))
      const y = (asArray(object.y) ?? []).map((value) => String(value))
      const rawValues = asArray(object.values)
      const values: [number, number, number][] = []
      if (rawValues) {
        for (const item of rawValues) {
          if (!Array.isArray(item) || item.length < 3) continue
          const a = num(item[0])
          const b = num(item[1])
          const value = num(item[2])
          if (a !== undefined && b !== undefined && value !== undefined) values.push([a, b, value])
        }
      }
      return { kind: 'heat', x, y, values }
    }
    case 'sankey':
    case 'graph': {
      const rawNodes = asArray(object.nodes)
      const rawLinks = asArray(object.links)
      const nodes = (rawNodes ?? [])
        .map((node) => (isRecord(node) ? { name: text(node.name, 80) ?? '' } : typeof node === 'string' ? { name: node } : undefined))
        .filter((node): node is { name: string } => node !== undefined && node.name !== '')
      const links = (rawLinks ?? [])
        .map((link) => {
          if (!isRecord(link)) return undefined
          const source = text(link.source ?? link.from, 80)
          const target = text(link.target ?? link.to, 80)
          if (!source || !target) return undefined
          return { source, target, value: num(link.value) ?? 1 }
        })
        .filter((link): link is { source: string; target: string; value: number } => link !== undefined)
      return { kind: 'sankey', nodes, links }
    }
    case 'candlestick': {
      const categories = (asArray(object.categories) ?? []).map((value) => String(value))
      const rawCandles = asArray(object.candles ?? object.rows) ?? []
      const candles = rawCandles
        .map((row) => (Array.isArray(row) ? row.map((value) => num(value)) : undefined))
        .filter((row): row is (number | undefined)[] => row !== undefined && row.length >= 4)
        .map((row) => row.slice(0, 4).map((value) => value ?? 0))
      return { kind: 'ohlc', categories, candles }
    }
    case 'radar': {
      const rawIndicators = asArray(object.indicators) ?? []
      const indicators = rawIndicators
        .map((item) => {
          if (typeof item === 'string') return { name: item, max: 100 }
          if (!isRecord(item)) return undefined
          const name = text(item.name, 60)
          return name ? { name, max: num(item.max) ?? 100 } : undefined
        })
        .filter((item): item is { name: string; max: number } => item !== undefined)
      const rawSeries = asArray(object.series) ?? []
      const series = rawSeries
        .map((item) => {
          if (!isRecord(item)) return undefined
          const values = numbers(item.value)
          if (values.length === 0) return undefined
          return { name: text(item.name, 60) ?? 'Series', value: values.map((value) => value ?? 0) }
        })
        .filter((item): item is { name: string; value: number[] } => item !== undefined)
      return { kind: 'radar', indicators, series }
    }
    case 'boxplot': {
      const categories = (asArray(object.categories) ?? []).map((value) => String(value))
      const rawRows = asArray(object.rows) ?? []
      const rows = rawRows
        .map((row) => (Array.isArray(row) ? row.map((value) => num(value)) : undefined))
        .filter((row): row is (number | undefined)[] => row !== undefined && row.length >= 5)
        .map((row) => row.slice(0, 5).map((value) => value ?? 0))
      return { kind: 'box', categories, rows }
    }
    case 'parallel': {
      const rawIndicators = asArray(object.indicators) ?? []
      const indicators = rawIndicators
        .map((item) => {
          if (typeof item === 'string') return { name: item, max: 100 }
          if (!isRecord(item)) return undefined
          const name = text(item.name, 60)
          return name ? { name, max: num(item.max) ?? 100 } : undefined
        })
        .filter((item): item is { name: string; max: number } => item !== undefined)
      const rawRows = asArray(object.rows) ?? []
      const rows = rawRows
        .map((row) => (Array.isArray(row) ? row.map((value) => num(value) ?? 0) : undefined))
        .filter((row): row is number[] => row !== undefined)
      return { kind: 'parallel', indicators, rows }
    }
    case 'tree': {
      if (object.tree !== undefined) return { kind: 'raw', value: object.tree }
      const rawItems = asArray(object.items)
      if (rawItems) {
        return {
          kind: 'raw',
          value: [
            {
              name: text(object.name, 60) ?? 'Root',
              children: rawItems
                .map((item) => (isRecord(item) ? { name: text(item.name, 60) ?? '', value: num(item.value) ?? 0 } : undefined))
                .filter((item): item is { name: string; value: number } => item !== undefined),
            },
          ],
        }
      }
      return { kind: 'raw', value: [] }
    }
    default: {
      const categories = (asArray(object.categories) ?? []).map((value) => String(value))
      const rawSeries = asArray(object.series)
      const series = (rawSeries ?? [])
        .map((item) => {
          if (!isRecord(item)) return undefined
          const values = numbers(item.data)
          if (values.length === 0) return undefined
          return { name: text(item.name, 60) ?? 'Series', data: values }
        })
        .filter((item): item is { name: string; data: (number | null)[] } => item !== undefined)
      return { kind: 'xy', categories, series }
    }
  }
}

/** Resolves a widget's inline data (or a fetched dataset) into MappedData. */
export function widgetChartData(widget: DashboardWidget): MappedData {
  const kind = widget.chart ?? 'line'
  const data = widget.data
  if (data === undefined || data === null) return emptyMapped(kind)
  const object = asObject(data)
  if (object) {
    const dataset = normalizeDataset(object)
    if (dataset) return mapDataset(dataKind(kind), dataset, widget.map)
  }
  return mappedFromData(kind, data)
}

// ---------------------------------------------------------------------------
// Option assembly
// ---------------------------------------------------------------------------

const PALETTE = ['#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#fb7185', '#22d3ee', '#f472b6', '#a3e635']

function deepMerge(base: unknown, extra: unknown): unknown {
  if (!isRecord(base) || !isRecord(extra)) return extra === undefined ? base : extra
  const result: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(extra)) {
    result[key] = deepMerge(result[key], value)
  }
  return result
}

function withOverrides(option: Record<string, unknown>, extra: unknown): EChartsOption {
  return (extra === undefined ? option : deepMerge(option, extra)) as EChartsOption
}

function itemData(mapped: MappedData): { name: string; value: number }[] {
  return mapped.kind === 'items' ? mapped.items : []
}

/** Builds a complete ECharts option for one cockpit chart. */
export function chartOption(
  kind: DashboardChartKind,
  mapped: MappedData,
  options?: Record<string, unknown>,
  range?: { min?: number; max?: number },
): EChartsOption {
  const base = {
    color: PALETTE,
    animationDuration: 500,
    animationEasing: 'cubicOut',
    textStyle: { fontSize: 12 },
    tooltip: { confine: true, textStyle: { fontSize: 12 } },
  }

  switch (kind) {
    case 'line':
    case 'area':
    case 'bar': {
      const xy = mapped.kind === 'xy' ? mapped : { categories: [], series: [] }
      const series = xy.series.map((item) => ({
        name: item.name,
        data: item.data,
        ...(kind === 'bar'
          ? {
              type: 'bar',
              barMaxWidth: 34,
              barCategoryGap: '38%',
              itemStyle: { borderRadius: [5, 5, 0, 0] },
              emphasis: { itemStyle: { shadowBlur: 14, shadowColor: 'rgba(2,6,23,0.35)' } },
            }
          : {
              type: 'line',
              smooth: true,
              symbol: 'circle',
              symbolSize: 5,
              lineStyle: { width: 2 },
              emphasis: { focus: 'series' },
              ...(kind === 'area' ? { areaStyle: { opacity: 0.24 } } : {}),
            }),
      }))
      return withOverrides(
        {
          ...base,
          tooltip: {
            trigger: 'axis',
            confine: true,
            textStyle: { fontSize: 12 },
            axisPointer: { type: 'line', lineStyle: { color: 'rgba(148,163,184,0.35)' } },
          },
          legend: series.length > 1
            ? { type: 'scroll', top: 0, itemWidth: 12, itemHeight: 8, itemGap: 14, textStyle: { fontSize: 11 } }
            : undefined,
          grid: { left: 10, right: 16, top: series.length > 1 ? 36 : 16, bottom: 8, containLabel: true },
          xAxis: { type: 'category', data: xy.categories, axisTick: { show: false } },
          yAxis: { type: 'value', scale: true },
          series,
        },
        options,
      )
    }
    case 'scatter': {
      const points = mapped.kind === 'points' ? mapped : { series: [] }
      return withOverrides(
        {
          ...base,
          tooltip: { trigger: 'item', confine: true },
          legend: points.series.length > 1 ? { type: 'scroll', top: 0, itemWidth: 10, itemHeight: 8 } : undefined,
          grid: { left: 12, right: 18, top: 20, bottom: 10, containLabel: true },
          xAxis: { type: 'value', scale: true, splitLine: { show: true } },
          yAxis: { type: 'value', scale: true, splitLine: { show: true } },
          series: points.series.map((item) => ({ type: 'scatter', name: item.name, data: item.data, symbolSize: 8 })),
        },
        options,
      )
    }
    case 'pie':
    case 'donut': {
      const items = itemData(mapped)
      const showLabels = items.length <= 8
      return withOverrides(
        {
          ...base,
          tooltip: { trigger: 'item', confine: true, textStyle: { fontSize: 12 } },
          legend: { type: 'scroll', bottom: 0, itemWidth: 12, itemHeight: 8, itemGap: 12, textStyle: { fontSize: 11 } },
          series: [
            {
              type: 'pie',
              radius: kind === 'donut' ? ['42%', '68%'] : '66%',
              center: ['50%', '46%'],
              data: items,
              itemStyle: { borderRadius: 6, borderWidth: 2 },
              label: {
                show: showLabels,
                position: 'inside',
                formatter: '{d}%',
                fontSize: 10,
                color: '#f8fafc',
                textBorderColor: 'rgba(2,6,23,0.65)',
                textBorderWidth: 2,
              },
              labelLine: { show: false },
            },
          ],
        },
        options,
      )
    }
    case 'gauge': {
      const items = itemData(mapped)
      const value = items[0]?.value ?? 0
      const max = range?.max !== undefined ? range.max : Math.max(100, Math.ceil(value * 1.25))
      const min = range?.min !== undefined ? range.min : 0
      return withOverrides(
        {
          ...base,
          series: [
            {
              type: 'gauge',
              min,
              max,
              progress: { show: true, width: 10, roundCap: true },
              axisLine: { lineStyle: { width: 10 } },
              axisTick: { show: false },
              splitLine: { show: false },
              axisLabel: { show: false },
              anchor: { show: false },
              pointer: { show: false },
              title: { show: items.length > 0, offsetCenter: [0, '36%'], fontSize: 12 },
              detail: { valueAnimation: true, fontSize: 26, offsetCenter: [0, '6%'], formatter: '{value}' },
              data: [{ value, name: items[0]?.name ?? '' }],
            },
          ],
        },
        options,
      )
    }
    case 'funnel': {
      const items = itemData(mapped)
      return withOverrides(
        {
          ...base,
          tooltip: { trigger: 'item', confine: true, textStyle: { fontSize: 12 } },
          series: [
            {
              type: 'funnel',
              left: '8%',
              right: '8%',
              top: 16,
              bottom: 12,
              sort: 'descending',
              gap: 2,
              data: items,
              label: { fontSize: 11 },
            },
          ],
        },
        options,
      )
    }
    case 'treemap':
    case 'sunburst': {
      const items = itemData(mapped)
      return withOverrides(
        {
          ...base,
          tooltip: { confine: true },
          series: [
            kind === 'treemap'
              ? { type: 'treemap', roam: false, nodeClick: false, breadcrumb: { show: false }, data: items, label: { fontSize: 10 } }
              : { type: 'sunburst', radius: [0, '88%'], data: items, label: { rotate: 'radial', fontSize: 9 } },
          ],
        },
        options,
      )
    }
    case 'heatmap': {
      const heat = mapped.kind === 'heat' ? mapped : { x: [], y: [], values: [] }
      const values = heat.values.map((entry) => entry[2])
      const min = values.length > 0 ? Math.min(...values) : 0
      const max = values.length > 0 ? Math.max(...values) : 1
      return withOverrides(
        {
          ...base,
          tooltip: { position: 'top', confine: true },
          grid: { left: 8, right: 16, top: 8, bottom: 46, containLabel: true },
          xAxis: { type: 'category', data: heat.x, splitArea: { show: true }, axisTick: { show: false } },
          yAxis: { type: 'category', data: heat.y, splitArea: { show: true }, axisTick: { show: false } },
          visualMap: {
            min,
            max,
            calculable: true,
            orient: 'horizontal',
            left: 'center',
            bottom: 0,
            itemWidth: 12,
            itemHeight: 100,
            textStyle: { fontSize: 10 },
            inRange: { color: ['#0e7490', '#22d3ee', '#a5f3fc'] },
          },
          series: [{ type: 'heatmap', data: heat.values, label: { show: heat.values.length <= 80, fontSize: 9 } }],
        },
        options,
      )
    }
    case 'radar': {
      const radar = mapped.kind === 'radar' ? mapped : { indicators: [], series: [] }
      return withOverrides(
        {
          ...base,
          tooltip: { confine: true },
          legend: { type: 'scroll', bottom: 0, itemWidth: 10, itemHeight: 8 },
          radar: {
            indicator: radar.indicators,
            radius: '66%',
            center: ['50%', '48%'],
            axisName: { fontSize: 11 },
            splitNumber: 4,
          },
          series: [{ type: 'radar', data: radar.series }],
        },
        options,
      )
    }
    case 'sankey': {
      const sankey = mapped.kind === 'sankey' ? mapped : { nodes: [], links: [] }
      return withOverrides(
        {
          ...base,
          tooltip: { trigger: 'item', confine: true },
          series: [
            {
              type: 'sankey',
              left: 8,
              right: 12,
              top: 8,
              bottom: 8,
              nodeAlign: 'justify',
              nodeGap: 10,
              lineStyle: { opacity: 0.35, curveness: 0.5 },
              emphasis: { focus: 'adjacency' },
              data: sankey.nodes,
              links: sankey.links,
              label: { fontSize: 10 },
            },
          ],
        },
        options,
      )
    }
    case 'graph': {
      const graph = mapped.kind === 'sankey' ? mapped : { nodes: [], links: [] }
      return withOverrides(
        {
          ...base,
          tooltip: { confine: true },
          series: [
            {
              type: 'graph',
              layout: 'force',
              roam: true,
              data: graph.nodes,
              links: graph.links,
              force: { repulsion: 140, edgeLength: 60 },
              label: { show: true, fontSize: 10 },
              edgeSymbol: ['none', 'arrow'],
              lineStyle: { opacity: 0.4, curveness: 0.15 },
            },
          ],
        },
        options,
      )
    }
    case 'tree': {
      const tree = mapped.kind === 'raw' ? mapped.value : []
      return withOverrides(
        {
          ...base,
          tooltip: { confine: true },
          series: [
            {
              type: 'tree',
              data: tree,
              layout: 'orthogonal',
              orient: 'LR',
              left: 8,
              right: 24,
              top: 8,
              bottom: 8,
              symbolSize: 7,
              initialTreeDepth: 2,
              expandAndCollapse: true,
              label: { fontSize: 10 },
              leaves: { label: { fontSize: 10 } },
            },
          ],
        },
        options,
      )
    }
    case 'candlestick': {
      const ohlc = mapped.kind === 'ohlc' ? mapped : { categories: [], candles: [] }
      return withOverrides(
        {
          ...base,
          tooltip: { trigger: 'axis', confine: true },
          grid: { left: 10, right: 16, top: 16, bottom: 8, containLabel: true },
          xAxis: { type: 'category', data: ohlc.categories, axisTick: { show: false } },
          yAxis: { type: 'value', scale: true },
          series: [
            {
              type: 'candlestick',
              data: ohlc.candles,
              itemStyle: { color: '#34d399', color0: '#fb7185', borderColor: '#34d399', borderColor0: '#fb7185' },
            },
          ],
        },
        options,
      )
    }
    case 'boxplot': {
      const box = mapped.kind === 'box' ? mapped : { categories: [], rows: [] }
      return withOverrides(
        {
          ...base,
          tooltip: { trigger: 'axis', confine: true },
          grid: { left: 10, right: 16, top: 16, bottom: 8, containLabel: true },
          xAxis: { type: 'category', data: box.categories, axisTick: { show: false } },
          yAxis: { type: 'value', scale: true },
          series: [{ type: 'boxplot', data: box.rows, boxWidth: ['20%', '46%'] }],
        },
        options,
      )
    }
    case 'parallel': {
      const parallel = mapped.kind === 'parallel' ? mapped : { indicators: [], rows: [] }
      return withOverrides(
        {
          ...base,
          parallelAxis: parallel.indicators.map((indicator, index) => ({
            dim: index,
            name: indicator.name,
            max: indicator.max,
            nameTextStyle: { fontSize: 10 },
          })),
          parallel: { left: 30, right: 40, top: 24, bottom: 16 },
          series: [{ type: 'parallel', data: parallel.rows, lineStyle: { width: 1.2, opacity: 0.6 } }],
        },
        options,
      )
    }
  }
}

// ---------------------------------------------------------------------------
// Demo dashboard (standalone previews)
// ---------------------------------------------------------------------------

const STAT_DEMO: Record<'en' | 'zh', DashboardWidget[]> = {
  en: [
    { id: 'kpi-revenue', type: 'stat', title: 'Revenue', value: '¥1.28M', delta: 12.4, unit: 'MTD', spark: [92, 98, 95, 103, 110, 108, 117, 121, 119, 126, 124, 128], x: 0, y: 0, w: 3, h: 2 },
    { id: 'kpi-orders', type: 'stat', title: 'Orders', value: '48,210', delta: 8.1, spark: [38, 41, 39, 44, 42, 46, 45, 47, 46, 49, 48, 48], x: 3, y: 0, w: 3, h: 2 },
    { id: 'kpi-sla', type: 'stat', title: 'Uptime', value: '99.2', unit: '%', delta: 0.4, spark: [98.6, 98.9, 99, 98.8, 99.1, 99.2, 99, 99.3, 99.2, 99.4, 99.3, 99.2], x: 6, y: 0, w: 3, h: 2 },
    { id: 'kpi-latency', type: 'stat', title: 'p95 latency', value: '182', unit: 'ms', delta: -6.3, spark: [210, 204, 198, 201, 193, 190, 188, 186, 184, 183, 182, 182], x: 9, y: 0, w: 3, h: 2 },
  ],
  zh: [
    { id: 'kpi-revenue', type: 'stat', title: '营收', value: '¥128 万', delta: 12.4, unit: '本月', spark: [92, 98, 95, 103, 110, 108, 117, 121, 119, 126, 124, 128], x: 0, y: 0, w: 3, h: 2 },
    { id: 'kpi-orders', type: 'stat', title: '订单', value: '48,210', delta: 8.1, spark: [38, 41, 39, 44, 42, 46, 45, 47, 46, 49, 48, 48], x: 3, y: 0, w: 3, h: 2 },
    { id: 'kpi-sla', type: 'stat', title: '可用性', value: '99.2', unit: '%', delta: 0.4, spark: [98.6, 98.9, 99, 98.8, 99.1, 99.2, 99, 99.3, 99.2, 99.4, 99.3, 99.2], x: 6, y: 0, w: 3, h: 2 },
    { id: 'kpi-latency', type: 'stat', title: 'p95 延迟', value: '182', unit: 'ms', delta: -6.3, spark: [210, 204, 198, 201, 193, 190, 188, 186, 184, 183, 182, 182], x: 9, y: 0, w: 3, h: 2 },
  ],
}

/** A demo dashboard used when the card is opened without a spec. */
export function demoDashboard(locale: 'en' | 'zh'): Dashboard {
  const dict = {
    en: {
      title: 'Operations Cockpit',
      subtitle: 'A sample dashboard — replace it with your own widgets and data sources.',
      revenue: 'Revenue vs cost',
      sources: 'Traffic sources',
      regions: 'Orders by region',
      sla: 'SLA',
      pages: 'Top pages',
      activity: 'Requests by hour',
      quality: 'Model quality',
    },
    zh: {
      title: '运营驾驶舱',
      subtitle: '示例看板——可替换为你自己的组件与数据源。',
      revenue: '营收与成本',
      sources: '流量来源',
      regions: '各区域订单',
      sla: '服务等级',
      pages: '热门页面',
      activity: '每小时请求量',
      quality: '模型质量',
    },
  }[locale]

  const base = normalizeDashboard({
    title: dict.title,
    subtitle: dict.subtitle,
    widgets: [
      ...STAT_DEMO[locale],
      {
        id: 'revenue',
        type: 'chart',
        chart: 'area',
        title: dict.revenue,
        x: 0,
        y: 2,
        w: 8,
        h: 5,
        data: {
          categories: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'],
          series: [
            { name: 'Revenue', data: [120, 180, 150, 220, 260, 300] },
            { name: 'Cost', data: [80, 110, 95, 140, 150, 170] },
          ],
        },
      },
      {
        id: 'sources',
        type: 'chart',
        chart: 'donut',
        title: dict.sources,
        x: 8,
        y: 2,
        w: 4,
        h: 5,
        data: {
          items: [
            { name: 'Direct', value: 42 },
            { name: 'Search', value: 28 },
            { name: 'Social', value: 18 },
            { name: 'Referral', value: 12 },
          ],
        },
      },
      {
        id: 'regions',
        type: 'chart',
        chart: 'bar',
        title: dict.regions,
        x: 0,
        y: 7,
        w: 4,
        h: 4,
        data: {
          categories: ['NA', 'EU', 'APAC', 'LATAM'],
          series: [{ name: 'Orders', data: [5200, 4100, 3800, 1900] }],
        },
      },
      {
        id: 'sla',
        type: 'chart',
        chart: 'gauge',
        title: dict.sla,
        x: 4,
        y: 7,
        w: 4,
        h: 4,
        min: 95,
        max: 100,
        data: { items: [{ name: 'Uptime', value: 99.2 }] },
      },
      {
        id: 'pages',
        type: 'table',
        title: dict.pages,
        x: 8,
        y: 7,
        w: 4,
        h: 4,
        data: {
          columns: ['Page', 'Views', 'Bounce'],
          rows: [
            ['/pricing', 8420, '12%'],
            ['/docs', 6310, '21%'],
            ['/blog', 4120, '38%'],
            ['/changelog', 2870, '17%'],
          ],
        },
      },
      {
        id: 'activity',
        type: 'chart',
        chart: 'heatmap',
        title: dict.activity,
        x: 0,
        y: 11,
        w: 8,
        h: 4,
        data: {
          x: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
          y: ['00', '06', '12', '18'],
          values: [
            [0, 0, 12], [1, 0, 9], [2, 0, 8], [3, 0, 11], [4, 0, 7],
            [0, 1, 42], [1, 1, 38], [2, 1, 41], [3, 1, 44], [4, 1, 36],
            [0, 2, 88], [1, 2, 92], [2, 2, 79], [3, 2, 95], [4, 2, 84],
            [0, 3, 55], [1, 3, 62], [2, 3, 58], [3, 3, 67], [4, 3, 71],
          ],
        },
      },
      {
        id: 'quality',
        type: 'chart',
        chart: 'radar',
        title: dict.quality,
        x: 8,
        y: 11,
        w: 4,
        h: 4,
        data: {
          indicators: ['Accuracy', 'Speed', 'Cost', 'Docs', 'UX'],
          series: [
            { name: 'Model A', value: [82, 74, 55, 70, 88] },
            { name: 'Model B', value: [76, 90, 72, 64, 80] },
          ],
        },
      },
    ],
  })

  return base
}

/** Re-maps a fetched dataset for a widget (used by the live data hook). */
export function datasetToMapped(kind: DashboardChartKind, dataset: Dataset, map?: ChartMapping): MappedData {
  return mapDataset(dataKind(kind), dataset, map)
}
