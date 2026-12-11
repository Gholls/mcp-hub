import { describe, expect, it } from 'vitest'
import {
  ECHARTS_DEFAULT_OPTION,
  ECHARTS_OPTION_GUIDE,
  ECHARTS_TEMPLATES,
  SUPPORTED_ECHARTS_TYPES,
  parseOption,
  summarizeOption,
  unsupportedChartTypes,
  withDarkTheme,
  withLightTheme,
} from '../shared/calc/echarts.ts'

describe('supported chart types', () => {
  it('renders every template with a supported series type', () => {
    for (const template of ECHARTS_TEMPLATES) {
      expect(unsupportedChartTypes(template.option), template.id).toEqual([])
    }
  })

  it('flags series types the renderer cannot draw', () => {
    expect(
      unsupportedChartTypes({ series: [{ type: 'heatmap' }, { type: 'line' }] } as never),
    ).toEqual(['heatmap'])
  })

  it('advertises the supported set in the agent guide', () => {
    expect(ECHARTS_OPTION_GUIDE).toContain(SUPPORTED_ECHARTS_TYPES.join(', '))
  })
})

describe('ECHARTS_TEMPLATES', () => {
  it('has unique ids and every template renders a series', () => {
    const ids = ECHARTS_TEMPLATES.map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const template of ECHARTS_TEMPLATES) {
      expect(template.label.en && template.label.zh).toBeTruthy()
      const summary = summarizeOption(template.option)
      expect(summary.seriesCount).toBeGreaterThan(0)
      expect(summary.chartTypes.length).toBeGreaterThan(0)
    }
  })
})

describe('ECHARTS_OPTION_GUIDE', () => {
  it('covers the common chart types', () => {
    for (const type of ['line', 'bar', 'pie', 'radar', 'scatter', 'sankey', 'funnel', 'gauge']) {
      expect(ECHARTS_OPTION_GUIDE).toContain(type)
    }
  })
  it('the default option is a valid line chart', () => {
    const summary = summarizeOption(ECHARTS_DEFAULT_OPTION)
    expect(summary.chartTypes).toEqual(['line'])
    expect(summary.points).toBe(5)
  })
})

describe('parseOption', () => {
  it('accepts an object as-is', () => {
    const option = { series: [{ type: 'bar', data: [1, 2] }] }
    expect(parseOption(option).option).toBe(option)
  })
  it('parses a JSON string', () => {
    const result = parseOption('{"series":[{"type":"line","data":[1]}]}')
    expect(result.option).toEqual({ series: [{ type: 'line', data: [1] }] })
  })
  it('rejects empty, non-object and malformed input', () => {
    expect(parseOption(undefined).error).toBeTruthy()
    expect(parseOption('').error).toBeTruthy()
    expect(parseOption('[1,2]').error).toBeTruthy()
    expect(parseOption('{bad').error).toBeTruthy()
    expect(parseOption(42).error).toBeTruthy()
  })
})

describe('summarizeOption', () => {
  it('reports chart types, series and points', () => {
    const summary = summarizeOption({
      title: { text: 'Revenue' },
      series: [
        { type: 'bar', data: [1, 2, 3] },
        { type: 'line', data: [4, 5] },
      ],
    })
    expect(summary.chartTypes).toEqual(['bar', 'line'])
    expect(summary.seriesCount).toBe(2)
    expect(summary.points).toBe(5)
    expect(summary.title).toBe('Revenue')
  })

  it('falls back to xAxis categories and counts sankey nodes', () => {
    expect(summarizeOption({ xAxis: { data: ['a', 'b', 'c'] }, series: [] }).points).toBe(3)
    expect(summarizeOption({ series: [{ type: 'sankey', nodes: [{}, {}], links: [] }] }).points).toBe(2)
  })
})

describe('withDarkTheme', () => {
  it('fills dark defaults without mutating the input', () => {
    const input = { series: [{ type: 'line', data: [1] }], xAxis: { type: 'category' } }
    const themed = withDarkTheme(input)
    expect(themed.backgroundColor).toBe('transparent')
    expect((themed.xAxis as Record<string, unknown>).axisLabel).toMatchObject({ color: '#94a3b8' })
    // original untouched
    expect((input.xAxis as Record<string, unknown>).axisLabel).toBeUndefined()
  })

  it('keeps user-provided values', () => {
    const themed = withDarkTheme({
      xAxis: { axisLabel: { color: '#ff0000' } },
      textStyle: { color: '#00ff00' },
    })
    expect((themed.xAxis as Record<string, unknown>).axisLabel).toMatchObject({ color: '#ff0000' })
    expect(themed.textStyle).toMatchObject({ color: '#00ff00' })
  })

  it('handles arrays of axes', () => {
    const themed = withDarkTheme({
      yAxis: [{ type: 'value' }, { type: 'log' }],
    })
    const axes = themed.yAxis as Record<string, unknown>[]
    expect(axes).toHaveLength(2)
    expect(axes[0].axisLine).toBeTruthy()
    expect(axes[1].splitLine).toBeTruthy()
  })
})

describe('withLightTheme', () => {
  it('fills light defaults for axes, tooltip and title', () => {
    const themed = withLightTheme({
      xAxis: { type: 'category' },
      tooltip: {},
      title: { text: 'Revenue' },
    })
    expect((themed.xAxis as Record<string, unknown>).axisLabel).toMatchObject({ color: '#475569' })
    expect(themed.tooltip).toMatchObject({ backgroundColor: 'rgba(255,255,255,0.98)' })
    expect(themed.title).toMatchObject({ textStyle: { color: '#0f172a' } })
  })

  it('keeps user-provided values', () => {
    const themed = withLightTheme({ textStyle: { color: '#123456' } })
    expect(themed.textStyle).toMatchObject({ color: '#123456' })
  })

  it('themes gauge, radar, visualMap and pie chrome', () => {
    const themed = withLightTheme({
      visualMap: { min: 0, max: 1 },
      radar: { indicator: [{ name: 'a' }] },
      series: [
        { type: 'gauge', data: [{ value: 1 }] },
        { type: 'pie', data: [{ name: 'a', value: 1 }] },
      ],
    })
    const series = themed.series as Record<string, unknown>[]
    const gauge = series[0] as Record<string, Record<string, unknown>>
    expect(gauge.detail).toMatchObject({ color: '#0f172a' })
    expect(gauge.axisLine.lineStyle).toMatchObject({ color: [[1, 'rgba(15,23,42,0.10)']] })
    const radar = themed.radar as Record<string, Record<string, unknown>>
    expect(radar.splitArea.areaStyle).toMatchObject({ color: ['rgba(15,23,42,0.04)', 'rgba(15,23,42,0.02)'] })
    expect(radar.axisName).toMatchObject({ color: '#475569' })
    expect(themed.visualMap).toMatchObject({ textStyle: { color: '#475569' } })
    expect((series[1] as Record<string, Record<string, unknown>>).itemStyle).toMatchObject({ borderColor: '#ffffff' })
  })

  it('keeps a user-provided gauge detail color', () => {
    const themed = withLightTheme({ series: [{ type: 'gauge', detail: { color: '#ff0000' } }] })
    expect((themed.series as Record<string, Record<string, unknown>>[])[0].detail).toMatchObject({ color: '#ff0000' })
  })
})
