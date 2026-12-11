import { describe, expect, it } from 'vitest'
import {
  chartOption,
  dashboardSummary,
  datasetToMapped,
  demoDashboard,
  DASHBOARD_CHART_KINDS,
  MAX_DASHBOARD_WIDGETS,
  normalizeDashboard,
  widgetChartData,
  type Dashboard,
  type DashboardWidget,
} from '../shared/calc/dashboard.ts'
import { datasetFromJson, type Dataset } from '../shared/calc/dataset.ts'
import type { EChartsOption } from '../shared/calc/echarts.ts'

function seriesOf(option: EChartsOption): Record<string, unknown>[] {
  const raw = (option as { series?: unknown }).series
  return Array.isArray(raw) ? (raw as Record<string, unknown>[]) : []
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

const sales: Dataset = datasetFromJson([
  ['month', 'revenue', 'cost'],
  ['Jan', 120, 80],
  ['Feb', 180, 110],
]) ?? { columns: [], rows: [], total: 0, truncated: false }

describe('normalizeDashboard', () => {
  it('applies grid defaults and clamps option ranges', () => {
    const dashboard = normalizeDashboard({})
    expect(dashboard.cols).toBe(12)
    expect(dashboard.rowHeight).toBe(88)
    expect(dashboard.gap).toBe(12)
    expect(dashboard.widgets).toEqual([])

    expect(normalizeDashboard({ cols: 99, rowHeight: 999, gap: 999 }).cols).toBe(24)
    expect(normalizeDashboard({ cols: 0, rowHeight: 1, gap: -5 })).toMatchObject({ cols: 1, rowHeight: 32, gap: 0 })
  })

  it('flows widgets left to right and wraps rows', () => {
    const dashboard = normalizeDashboard({ widgets: Array.from({ length: 5 }, (_, index) => ({ type: 'stat', value: index })) })
    expect(dashboard.widgets.map((widget) => [widget.x, widget.y])).toEqual([
      [0, 0],
      [3, 0],
      [6, 0],
      [9, 0],
      [0, 2],
    ])
  })

  it('clamps explicit cells inside the grid', () => {
    const dashboard = normalizeDashboard({
      widgets: [
        { type: 'stat', x: 10, y: 0, w: 6 },
        { type: 'stat', x: -3, y: 999, h: 99 },
      ],
    })
    const [first, second] = dashboard.widgets
    expect(first).toMatchObject({ x: 10, w: 2 })
    expect(second).toMatchObject({ x: 0, y: 200, h: 40 })
  })

  it('reads size aliases and type defaults', () => {
    const dashboard = normalizeDashboard({
      widgets: [
        { type: 'chart', chart: 'heatmap' },
        { type: 'table', span: 4 },
        { type: 'markdown' },
      ],
    })
    expect(dashboard.widgets[0]).toMatchObject({ w: 6, h: 5 })
    expect(dashboard.widgets[1]).toMatchObject({ w: 4, h: 5 })
    expect(dashboard.widgets[2]).toMatchObject({ w: 6, h: 3 })
  })

  it('deduplicates widget ids', () => {
    const dashboard = normalizeDashboard({
      widgets: [
        { id: 'a', type: 'stat' },
        { id: 'a', type: 'stat' },
        { id: 'a', type: 'stat' },
      ],
    })
    expect(dashboard.widgets.map((widget) => widget.id)).toEqual(['a', 'a-2', 'a-3'])
  })

  it('normalizes chart aliases and falls back to line', () => {
    const dashboard = normalizeDashboard({
      widgets: [
        { type: 'chart', chart: 'column' },
        { type: 'chart', chart: 'Doughnut' },
        { type: 'chart', chart: 'area-chart' },
        { type: 'chart', chart: 'bubble' },
        { type: 'chart' },
      ],
    })
    expect(dashboard.widgets.map((widget) => widget.chart)).toEqual(['bar', 'donut', 'area', 'line', 'line'])
  })

  it('infers widget types from the payload', () => {
    const dashboard = normalizeDashboard({
      widgets: [{ value: 42 }, { rows: [[1, 2]] }, { body: '**hi**' }, { chart: 'pie' }],
    })
    expect(dashboard.widgets.map((widget) => widget.type)).toEqual(['stat', 'table', 'markdown', 'chart'])
    expect(dashboard.widgets[0]?.value).toBe(42)
    expect(dashboard.widgets[1]?.data).toEqual({ rows: [[1, 2]] })
  })

  it('caps the widget count', () => {
    const dashboard = normalizeDashboard({
      widgets: Array.from({ length: MAX_DASHBOARD_WIDGETS + 6 }, () => ({ type: 'stat' })),
    })
    expect(dashboard.widgets).toHaveLength(MAX_DASHBOARD_WIDGETS)
  })

  it('accepts a JSON string and nested spec/layout', () => {
    const fromString = normalizeDashboard(JSON.stringify({ cols: 6, widgets: [{ type: 'stat', value: 1 }] }))
    expect(fromString.cols).toBe(6)
    expect(fromString.widgets).toHaveLength(1)

    const nested = normalizeDashboard({ spec: { cols: 8, widgets: JSON.stringify([{ type: 'stat', value: 2 }]) } })
    expect(nested.cols).toBe(8)
    expect(nested.widgets[0]?.value).toBe(2)

    const layout = normalizeDashboard({ layout: { cols: 10, rowHeight: 100, gap: 4 }, widgets: [] })
    expect(layout).toMatchObject({ cols: 10, rowHeight: 100, gap: 4 })
  })

  it('normalizes sources, mappings and option overrides', () => {
    const dashboard = normalizeDashboard({
      widgets: [
        {
          type: 'chart',
          chart: 'bar',
          source: { tool: 'dataset', args: { url: 'https://example.com/a.csv' }, path: 'data.items' },
          map: { category: 'month', value: ['revenue', 'cost'] },
          options: { grid: { left: 30 } },
        },
      ],
    })
    expect(dashboard.widgets[0]?.source).toEqual({ tool: 'dataset', args: { url: 'https://example.com/a.csv' }, path: 'data.items' })
    expect(dashboard.widgets[0]?.map).toEqual({ category: 'month', value: ['revenue', 'cost'] })
    expect(dashboard.widgets[0]?.options).toEqual({ grid: { left: 30 } })
  })

  it('keeps titles and subtitles trimmed', () => {
    const dashboard = normalizeDashboard({ title: '  Ops  ', subtitle: ' Live ', widgets: [{ type: 'stat', title: ' KPI ', subtitle: ' now ' }] })
    expect(dashboard.title).toBe('Ops')
    expect(dashboard.subtitle).toBe('Live')
    expect(dashboard.widgets[0]).toMatchObject({ title: 'KPI', subtitle: 'now' })
  })
})

describe('dashboardSummary', () => {
  const widget = (type: DashboardWidget['type']): DashboardWidget => ({ id: type, type, x: 0, y: 0, w: 3, h: 2 })

  it('counts widgets by kind', () => {
    const dashboard: Dashboard = {
      title: 'Ops',
      cols: 12,
      rowHeight: 88,
      gap: 12,
      widgets: [widget('chart'), widget('chart'), widget('stat'), widget('table')],
    }
    expect(dashboardSummary(dashboard)).toBe('“Ops”: 4 widgets (2 charts, 1 KPI, 1 table) on a 12-column grid.')
  })

  it('handles empty and untitled dashboards', () => {
    expect(dashboardSummary({ cols: 6, rowHeight: 88, gap: 12, widgets: [] })).toBe('Dashboard: 0 widgets on a 6-column grid.')
  })
})

describe('widgetChartData', () => {
  const widget = (chart: DashboardWidget['chart'], data?: unknown): DashboardWidget => ({
    id: 'w',
    type: 'chart',
    chart,
    x: 0,
    y: 0,
    w: 6,
    h: 4,
    data,
  })

  it('reads pre-shaped category/series data', () => {
    const mapped = widgetChartData(widget('line', { categories: ['Jan', 'Feb'], series: [{ name: 'Revenue', data: [1, 2] }] }))
    expect(mapped).toEqual({ kind: 'xy', categories: ['Jan', 'Feb'], series: [{ name: 'Revenue', data: [1, 2] }] })
  })

  it('maps a tabular dataset using the widget mapping', () => {
    const mapped = widgetChartData({ ...widget('bar'), data: sales, map: { category: 'month', value: 'cost' } })
    expect(mapped).toEqual({
      kind: 'xy',
      categories: ['Jan', 'Feb'],
      series: [{ name: 'cost', data: [80, 110] }],
    })
  })

  it('reads items, heat, candles and trees', () => {
    expect(widgetChartData(widget('donut', { items: [{ name: 'A', value: 2 }] }))).toEqual({
      kind: 'items',
      items: [{ name: 'A', value: 2 }],
    })
    expect(widgetChartData(widget('heatmap', { x: ['a'], y: ['b'], values: [[0, 0, 3]] })).kind).toBe('heat')
    expect(widgetChartData(widget('candlestick', { categories: ['Mon'], candles: [[1, 2, 0, 1]] })).kind).toBe('ohlc')
    expect(widgetChartData(widget('tree', { items: [{ name: 'A', value: 1 }] })).kind).toBe('raw')
  })

  it('returns empty mapped data when nothing is provided', () => {
    expect(widgetChartData(widget('line'))).toEqual({ kind: 'xy', categories: [], series: [] })
    expect(widgetChartData(widget('pie'))).toEqual({ kind: 'items', items: [] })
  })
})

describe('chartOption', () => {
  it('builds line, area and bar series with overrides merged', () => {
    const mapped = datasetToMapped('line', sales)
    const line = seriesOf(chartOption('line', mapped))
    expect(line[0]).toMatchObject({ type: 'line', name: 'revenue', data: [120, 180] })

    const area = seriesOf(chartOption('area', mapped))
    expect(recordOf(area[0]?.areaStyle)).toMatchObject({ opacity: 0.24 })

    const bar = chartOption('bar', mapped, { grid: { left: 44 } })
    expect(seriesOf(bar)[0]).toMatchObject({ type: 'bar' })
    expect(recordOf(bar.grid).left).toBe(44)
    expect(recordOf(bar.grid).bottom).toBe(8)
  })

  it('builds pie and donut radius variants', () => {
    const mapped = datasetToMapped('pie', sales)
    expect(seriesOf(chartOption('pie', mapped))[0]?.radius).toBe('66%')
    expect(seriesOf(chartOption('donut', mapped))[0]?.radius).toEqual(['42%', '68%'])
  })

  it('applies gauge range, heatmap scale and candlestick colors', () => {
    const gauge = seriesOf(chartOption('gauge', datasetToMapped('gauge', sales), undefined, { min: 0, max: 200 }))[0]
    expect(gauge).toMatchObject({ type: 'gauge', min: 0, max: 200 })

    const heat = chartOption('heatmap', widgetChartData({ id: 'h', type: 'chart', chart: 'heatmap', x: 0, y: 0, w: 6, h: 4, data: { x: ['a'], y: ['b'], values: [[0, 0, 3], [0, 0, 9]] } }))
    expect(recordOf(heat.visualMap)).toMatchObject({ min: 3, max: 9 })

    const candles = seriesOf(chartOption('candlestick', widgetChartData({ id: 'c', type: 'chart', chart: 'candlestick', x: 0, y: 0, w: 6, h: 4, data: { categories: ['Mon'], candles: [[1, 2, 0, 1]] } })))[0]
    expect(recordOf(candles?.itemStyle)).toMatchObject({ color: '#34d399', color0: '#fb7185' })
  })

  it('produces a renderable series for every chart kind', () => {
    const samples: Record<string, DashboardWidget> = {
      line: { id: 'x', type: 'chart', chart: 'line', x: 0, y: 0, w: 6, h: 4, data: sales },
      area: { id: 'x', type: 'chart', chart: 'area', x: 0, y: 0, w: 6, h: 4, data: sales },
      bar: { id: 'x', type: 'chart', chart: 'bar', x: 0, y: 0, w: 6, h: 4, data: sales },
      scatter: { id: 'x', type: 'chart', chart: 'scatter', x: 0, y: 0, w: 6, h: 4, data: { points: [[1, 2]] } },
      pie: { id: 'x', type: 'chart', chart: 'pie', x: 0, y: 0, w: 6, h: 4, data: { items: [{ name: 'A', value: 1 }] } },
      donut: { id: 'x', type: 'chart', chart: 'donut', x: 0, y: 0, w: 6, h: 4, data: { items: [{ name: 'A', value: 1 }] } },
      radar: { id: 'x', type: 'chart', chart: 'radar', x: 0, y: 0, w: 6, h: 4, data: { indicators: ['a'], series: [{ name: 'S', value: [1] }] } },
      heatmap: { id: 'x', type: 'chart', chart: 'heatmap', x: 0, y: 0, w: 6, h: 4, data: { x: ['a'], y: ['b'], values: [[0, 0, 1]] } },
      gauge: { id: 'x', type: 'chart', chart: 'gauge', x: 0, y: 0, w: 3, h: 4, data: { items: [{ name: 'A', value: 70 }] } },
      funnel: { id: 'x', type: 'chart', chart: 'funnel', x: 0, y: 0, w: 6, h: 4, data: { items: [{ name: 'A', value: 1 }] } },
      sankey: { id: 'x', type: 'chart', chart: 'sankey', x: 0, y: 0, w: 6, h: 4, data: { nodes: ['a', 'b'], links: [{ source: 'a', target: 'b', value: 1 }] } },
      treemap: { id: 'x', type: 'chart', chart: 'treemap', x: 0, y: 0, w: 6, h: 4, data: { items: [{ name: 'A', value: 1 }] } },
      candlestick: { id: 'x', type: 'chart', chart: 'candlestick', x: 0, y: 0, w: 6, h: 4, data: { categories: ['Mon'], candles: [[1, 2, 0, 1]] } },
      graph: { id: 'x', type: 'chart', chart: 'graph', x: 0, y: 0, w: 6, h: 4, data: { nodes: ['a', 'b'], links: [{ source: 'a', target: 'b', value: 1 }] } },
      tree: { id: 'x', type: 'chart', chart: 'tree', x: 0, y: 0, w: 6, h: 4, data: { items: [{ name: 'A', value: 1 }] } },
      sunburst: { id: 'x', type: 'chart', chart: 'sunburst', x: 0, y: 0, w: 6, h: 4, data: { items: [{ name: 'A', value: 1 }] } },
      boxplot: { id: 'x', type: 'chart', chart: 'boxplot', x: 0, y: 0, w: 6, h: 4, data: { categories: ['A'], rows: [[1, 2, 3, 4, 5]] } },
      parallel: { id: 'x', type: 'chart', chart: 'parallel', x: 0, y: 0, w: 6, h: 4, data: { indicators: ['a'], rows: [[1]] } },
    }
    expect(Object.keys(samples).sort()).toEqual([...DASHBOARD_CHART_KINDS].sort())
    for (const kind of DASHBOARD_CHART_KINDS) {
      const widget = samples[kind]
      const series = seriesOf(chartOption(kind, widgetChartData(widget)))
      expect(series.length, kind).toBeGreaterThan(0)
      expect(typeof series[0]?.type, kind).toBe('string')
    }
  })
})

describe('datasetToMapped', () => {
  it('maps datasets for chart kinds', () => {
    expect(datasetToMapped('line', sales)).toMatchObject({ kind: 'xy' })
    expect(datasetToMapped('donut', sales)).toMatchObject({ kind: 'items' })
  })
})

describe('spark series', () => {
  it('keeps numeric spark points and caps the length', () => {
    const long = Array.from({ length: 60 }, (_, index) => index)
    const dashboard = normalizeDashboard({
      widgets: [{ id: 's', type: 'stat', value: 1, spark: [...long, Number.NaN] }],
    })
    expect(dashboard.widgets[0]?.spark).toHaveLength(48)
    expect(dashboard.widgets[0]?.spark?.at(-1)).toBe(59)
  })

  it('drops non-arrays and single points', () => {
    const dashboard = normalizeDashboard({
      widgets: [
        { id: 'a', type: 'stat', value: 1, spark: 'nope' },
        { id: 'b', type: 'stat', value: 2, spark: [5] },
      ],
    })
    expect(dashboard.widgets[0]?.spark).toBeUndefined()
    expect(dashboard.widgets[1]?.spark).toBeUndefined()
  })

  it('ships sparks with every demo stat', () => {
    for (const locale of ['en', 'zh'] as const) {
      for (const widget of demoDashboard(locale).widgets.filter((entry) => entry.type === 'stat')) {
        expect(widget.spark?.length).toBeGreaterThanOrEqual(2)
      }
    }
  })
})

describe('demoDashboard', () => {
  it('builds a complete sample dashboard in both locales', () => {
    const en = demoDashboard('en')
    expect(en.title).toBe('Operations Cockpit')
    expect(en.widgets).toHaveLength(11)
    const gauge = en.widgets.find((widget) => widget.chart === 'gauge')
    expect(gauge).toMatchObject({ type: 'chart', min: 95, max: 100 })
    expect(en.widgets.filter((widget) => widget.type === 'stat')).toHaveLength(4)
    for (const widget of en.widgets) {
      expect(widget.x + widget.w).toBeLessThanOrEqual(en.cols)
      expect(widget.y + widget.h).toBeLessThanOrEqual(16)
    }

    const zh = demoDashboard('zh')
    expect(zh.title).toBe('运营驾驶舱')
    expect(zh.widgets[0]?.title).toBe('营收')
  })
})
