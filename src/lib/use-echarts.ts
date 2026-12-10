import { useCallback, useEffect, useRef } from 'react'
import { init, type ECharts } from './echarts-slim.ts'
import { withDarkTheme, withLightTheme, type EChartsOption } from '@shared/calc/echarts.ts'
import { useDocumentTheme, type UiTheme } from './host-theme.ts'

const PNG_BACKGROUND: Record<UiTheme, string> = { light: '#ffffff', dark: '#0b0d17' }

export function useECharts(option: EChartsOption | undefined, onClick?: (params: unknown) => void) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<ECharts | null>(null)
  const clickRef = useRef(onClick)
  const theme = useDocumentTheme()

  useEffect(() => {
    clickRef.current = onClick
  })

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const chart = init(el, undefined, { renderer: 'canvas' })
    chartRef.current = chart
    chart.on('click', (params: unknown) => clickRef.current?.(params))
    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(el)
    return () => {
      observer.disconnect()
      chart.dispose()
      chartRef.current = null
    }
  }, [])

  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !option) return
    chart.setOption(theme === 'light' ? withLightTheme(option) : withDarkTheme(option), {
      notMerge: true,
      lazyUpdate: true,
    })
    chart.resize()
  }, [option, theme])

  const downloadPng = useCallback(
    (name = 'chart') => {
      const chart = chartRef.current
      if (!chart) return
      const url = chart.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: PNG_BACKGROUND[theme] })
      const link = document.createElement('a')
      link.href = url
      link.download = `${name}.png`
      link.click()
    },
    [theme],
  )

  return { ref: containerRef, downloadPng }
}
