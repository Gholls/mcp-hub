import { useEffect, useMemo, useState } from 'react'
import type { Locale } from '@shared/types.ts'
import {
  datasetFromJson,
  MAX_DATASET_ROWS,
  normalizeDataset,
  parseDelimited,
} from '@shared/calc/dataset.ts'
import type { Dataset, DatasetCell, DatasetColumnType } from '@shared/calc/dataset.ts'
import type { WidgetProps } from '../registry.ts'
import { Segmented, WidgetShell } from '../../components/ui.tsx'
import CopyButton from '../../components/CopyButton.tsx'
import { useMcp } from '../../lib/mcp-app.ts'
import { readEnum, readNumber, readString } from '../params.ts'

type Dict = Record<string, string>
const T: Record<Locale, Dict> = {
  en: {
    title: 'Dataset',
    pasteLabel: 'Paste CSV or JSON',
    pastePlaceholder: 'city,population\nTokyo,37400068',
    urlLabel: 'CSV or JSON URL',
    urlPlaceholder: 'https://example.com/data.csv',
    load: 'Load',
    loading: 'Loading…',
    clear: 'Clear',
    formatAuto: 'Auto',
    formatCsv: 'CSV',
    formatJson: 'JSON',
    parseError: 'Could not parse this input. Check the CSV or JSON.',
    loadError: 'Could not load that URL.',
    needHost: 'Loading a URL needs an MCP host. Paste the data below instead.',
    rowsColumns: '{rows} rows × {cols} columns',
    truncated: 'truncated',
    showing: 'Showing the first {shown} of {total} rows.',
    copyCsv: 'Copy CSV',
    copyJson: 'Copy JSON',
    empty: 'No tabular data to show yet.',
    sampleHint: 'Sample data — paste your own CSV/JSON or load a URL to replace it.',
    tableCaption: 'Dataset preview',
  },
  zh: {
    title: '数据集',
    pasteLabel: '粘贴 CSV 或 JSON',
    pastePlaceholder: 'city,population\nTokyo,37400068',
    urlLabel: 'CSV 或 JSON 链接',
    urlPlaceholder: 'https://example.com/data.csv',
    load: '加载',
    loading: '加载中…',
    clear: '清空',
    formatAuto: '自动',
    formatCsv: 'CSV',
    formatJson: 'JSON',
    parseError: '无法解析该输入，请检查 CSV 或 JSON。',
    loadError: '无法加载该链接。',
    needHost: '加载链接需要 MCP 宿主。请改为在下方粘贴数据。',
    rowsColumns: '{rows} 行 × {cols} 列',
    truncated: '已截断',
    showing: '仅显示前 {shown} 行，共 {total} 行。',
    copyCsv: '复制 CSV',
    copyJson: '复制 JSON',
    empty: '暂无可显示的表格数据。',
    sampleHint: '示例数据——粘贴你自己的 CSV / JSON 或加载链接来替换。',
    tableCaption: '数据预览',
  },
}

const FORMATS = ['auto', 'csv', 'json'] as const
type Format = (typeof FORMATS)[number]

const PREVIEW_ROWS = 200

const SAMPLE_CSV = `city,country,population,coastal
Tokyo,Japan,37400068,true
Delhi,India,29399141,false
Shanghai,China,27795702,true
Sao Paulo,Brazil,22429917,false
Mexico City,Mexico,21818936,false
Cairo,Egypt,21322750,false`

const SAMPLE_DATASET = parseDelimited(SAMPLE_CSV)

const CHIP: Record<DatasetColumnType, string> = {
  number: 'border-brand-400/30 bg-brand-500/10 text-brand-300',
  boolean: 'border-accent-400/30 bg-accent-500/10 text-accent-300',
  string: 'border-white/10 bg-white/5 text-slate-400',
}

const CELL: Record<DatasetColumnType, string> = {
  number: 'text-right font-mono tabular-nums text-slate-100',
  boolean: 'text-left font-mono text-accent-300',
  string: 'text-left text-slate-300',
}

interface PendingUrl {
  url: string
  path?: string
  format: Format
  limit: number
}

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match))
}

function clampLimit(value: number): number {
  return Math.min(MAX_DATASET_ROWS, Math.max(1, Math.round(value)))
}

function parseJsonInput(value: unknown, path?: string): Dataset | undefined {
  let parsed: unknown = value
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value)
    } catch {
      return undefined
    }
  }
  const dataset = datasetFromJson(parsed, path)
  return dataset && dataset.columns.length > 0 ? dataset : undefined
}

function parseTextInput(value: string, format: Format, path?: string): Dataset | undefined {
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  const looksJson = format === 'json' || (format === 'auto' && /^[[{]/.test(trimmed))
  if (looksJson) {
    try {
      const dataset = datasetFromJson(JSON.parse(trimmed), path)
      return dataset && dataset.columns.length > 0 ? dataset : undefined
    } catch {
      return undefined
    }
  }
  const dataset = parseDelimited(trimmed)
  return dataset.columns.length > 0 ? dataset : undefined
}

function readDatasetResult(structured: unknown, path?: string): Dataset | undefined {
  if (structured === null || typeof structured !== 'object') return undefined
  const record = structured as Record<string, unknown>
  const raw = record.dataset ?? structured
  const dataset = normalizeDataset(raw) ?? datasetFromJson(raw, path)
  return dataset && dataset.columns.length > 0 ? dataset : undefined
}

function formatCell(value: DatasetCell | undefined): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '—'
  return value
}

function escapeCsv(value: DatasetCell | undefined): string {
  if (value === null || value === undefined) return ''
  const text = String(value)
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function toCsv(dataset: Dataset): string {
  const header = dataset.columns.map((column) => escapeCsv(column.name)).join(',')
  const body = dataset.rows.map((row) => row.map((cell) => escapeCsv(cell)).join(','))
  return [header, ...body].join('\n')
}

export default function DatasetWidget({ locale, initial }: WidgetProps) {
  const d = T[locale] ?? T.en
  const { connected, callTool } = useMcp()

  const [dataset, setDataset] = useState<Dataset>(() => SAMPLE_DATASET)
  const [sample, setSample] = useState(true)
  const [text, setText] = useState('')
  const [url, setUrl] = useState('')
  const [format, setFormat] = useState<Format>('auto')
  const [path, setPath] = useState<string | undefined>(undefined)
  const [limit, setLimit] = useState(MAX_DATASET_ROWS)
  const [pendingUrl, setPendingUrl] = useState<PendingUrl | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const csv = readString(initial, 'csv')
    const jsonRaw = initial.json
    const urlValue = readString(initial, 'url', '').trim()
    const pathValue = readString(initial, 'path') || undefined
    const formatValue = readEnum(initial, 'format', FORMATS, 'auto')
    const limitValue = clampLimit(readNumber(initial, 'limit', MAX_DATASET_ROWS))

    setFormat(formatValue)
    setPath(pathValue)
    setLimit(limitValue)

    if (csv.trim() !== '') {
      const parsed = parseTextInput(csv, 'csv', pathValue)
      setText(csv)
      setUrl('')
      setPendingUrl(null)
      setBusy(false)
      if (parsed) {
        setDataset(parsed)
        setSample(false)
        setError('')
      } else {
        setError(d.parseError)
      }
      return
    }

    if (jsonRaw !== undefined && jsonRaw !== null && !(typeof jsonRaw === 'string' && jsonRaw.trim() === '')) {
      const textValue = typeof jsonRaw === 'string' ? jsonRaw : JSON.stringify(jsonRaw, null, 2) ?? ''
      const parsed = parseJsonInput(jsonRaw, pathValue)
      setText(textValue)
      setUrl('')
      setPendingUrl(null)
      setBusy(false)
      if (parsed) {
        setDataset(parsed)
        setSample(false)
        setError('')
      } else {
        setError(d.parseError)
      }
      return
    }

    if (urlValue !== '') {
      setText('')
      setUrl(urlValue)
      setError('')
      setPendingUrl({ url: urlValue, path: pathValue, format: formatValue, limit: limitValue })
      return
    }

    setText('')
    setUrl('')
    setPendingUrl(null)
    setBusy(false)
    setDataset(SAMPLE_DATASET)
    setSample(true)
    setError('')
  }, [initial, d])

  useEffect(() => {
    if (!pendingUrl) return
    if (!connected) {
      setError(d.needHost)
      setBusy(false)
      return
    }
    let cancelled = false
    setBusy(true)
    setError('')
    void (async () => {
      try {
        const res = await callTool('dataset', {
          url: pendingUrl.url,
          path: pendingUrl.path,
          format: pendingUrl.format,
          limit: pendingUrl.limit,
          full: true,
        })
        if (cancelled) return
        const parsed = readDatasetResult(res.structuredContent, pendingUrl.path)
        if (parsed) {
          setDataset(parsed)
          setSample(false)
        } else {
          setError(d.parseError)
        }
      } catch {
        if (!cancelled) setError(d.loadError)
      } finally {
        if (!cancelled) setBusy(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [pendingUrl, connected, callTool, d])

  function applyText(value: string, nextFormat: Format) {
    if (value.trim() === '') return
    const parsed = parseTextInput(value, nextFormat, path)
    if (parsed) {
      setDataset(parsed)
      setSample(false)
      setError('')
    } else {
      setError(d.parseError)
    }
  }

  function handleText(value: string) {
    setText(value)
    setPendingUrl(null)
    setBusy(false)
    applyText(value, format)
  }

  function handleFormat(next: Format) {
    setFormat(next)
    applyText(text, next)
  }

  function handleLoad() {
    const target = url.trim()
    if (target === '') return
    setPendingUrl({ url: target, path, format, limit })
  }

  function handleClear() {
    setText('')
    setUrl('')
    setFormat('auto')
    setError('')
    setPendingUrl(null)
    setBusy(false)
    setDataset(SAMPLE_DATASET)
    setSample(true)
  }

  const visibleRows = useMemo(() => dataset.rows.slice(0, PREVIEW_ROWS), [dataset])
  const showMore = dataset.total > visibleRows.length
  const csvValue = useMemo(() => toCsv(dataset), [dataset])
  const jsonValue = useMemo(() => JSON.stringify({ columns: dataset.columns, rows: dataset.rows }, null, 2) ?? '', [dataset])
  const summary = fill(d.rowsColumns, { rows: dataset.total, cols: dataset.columns.length }) + (dataset.truncated ? ` · ${d.truncated}` : '')

  return (
    <WidgetShell title={d.title} icon="🗃️" footer={summary}>
      <div className="flex flex-col gap-3">
        {sample ? <p className="text-xs leading-relaxed text-slate-500">{d.sampleHint}</p> : null}

        <div className="flex items-stretch gap-2">
          <input
            type="text"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                handleLoad()
              }
            }}
            placeholder={d.urlPlaceholder}
            aria-label={d.urlLabel}
            autoComplete="off"
            spellCheck={false}
            inputMode="url"
            className="min-w-0 flex-1 rounded-lg border border-white/10 bg-ink-950/80 px-3 py-2 font-mono text-xs text-slate-200 outline-none transition placeholder:text-slate-500 focus:border-brand-400/60"
          />
          <button
            type="button"
            onClick={handleLoad}
            disabled={busy || url.trim() === ''}
            className="shrink-0 rounded-lg bg-gradient-to-r from-brand-500 to-accent-500 px-4 py-2 text-sm font-medium text-ink-950 transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? d.loading : d.load}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="w-44">
            <Segmented
              value={format}
              onChange={handleFormat}
              options={[
                { value: 'auto', label: d.formatAuto },
                { value: 'csv', label: d.formatCsv },
                { value: 'json', label: d.formatJson },
              ]}
            />
          </div>
          <button
            type="button"
            onClick={handleClear}
            className="rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-white/20 hover:text-white"
          >
            {d.clear}
          </button>
        </div>

        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-slate-300">{d.pasteLabel}</span>
          <textarea
            value={text}
            onChange={(event) => handleText(event.target.value)}
            rows={4}
            spellCheck={false}
            placeholder={d.pastePlaceholder}
            aria-label={d.pasteLabel}
            className="w-full resize-y rounded-lg border border-white/10 bg-ink-950/80 px-3 py-2 font-mono text-xs leading-relaxed text-slate-200 outline-none transition placeholder:text-slate-500 focus:border-brand-400/60"
          />
        </label>

        <div aria-live="polite" className="min-h-[1.25rem]">
          {error ? (
            <p role="alert" className="text-xs text-amber-400">
              {error}
            </p>
          ) : null}
        </div>

        {dataset.columns.length === 0 ? (
          <p className="rounded-xl border border-dashed border-white/15 bg-ink-900/40 px-3 py-6 text-center text-xs text-slate-500">{d.empty}</p>
        ) : (
          <>
            <div className="max-h-[340px] overflow-auto rounded-xl border border-white/8 bg-ink-950/40">
              <table className="w-full border-collapse text-left text-xs" aria-label={d.tableCaption}>
                <thead className="sticky top-0 z-10 bg-ink-900">
                  <tr>
                    {dataset.columns.map((column, index) => (
                      <th
                        key={`${index}-${column.name}`}
                        scope="col"
                        className={`whitespace-nowrap border-b border-white/10 px-3 py-2 align-bottom font-medium text-slate-300 ${column.type === 'number' ? 'text-right' : 'text-left'}`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <span className="max-w-[12rem] truncate">{column.name}</span>
                          <span className={`rounded border px-1 py-px font-mono text-[10px] font-normal leading-4 ${CHIP[column.type]}`}>{column.type}</span>
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((row, rowIndex) => (
                    <tr key={rowIndex} className="odd:bg-white/[0.02] hover:bg-white/[0.06]">
                      {dataset.columns.map((column, columnIndex) => (
                        <td
                          key={`${columnIndex}-${column.name}`}
                          className={`whitespace-nowrap border-b border-white/5 px-3 py-1.5 align-top ${CELL[column.type]}`}
                        >
                          {formatCell(row[columnIndex])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {showMore ? <p className="text-[11px] text-slate-500">{fill(d.showing, { shown: visibleRows.length, total: dataset.total })}</p> : null}

            <div className="flex flex-wrap items-center gap-2">
              <CopyButton value={csvValue} label={d.copyCsv} />
              <CopyButton value={jsonValue} label={d.copyJson} />
            </div>
          </>
        )}
      </div>
    </WidgetShell>
  )
}
