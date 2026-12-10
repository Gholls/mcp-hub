/**
 * Dataset parsing and chart mapping (pure, shared by the widgets and the MCP
 * server). A dataset is a small, JSON-safe table: named columns plus rows of
 * primitives. The cockpit binds chart widgets to datasets; the `dataset` tool
 * fetches them so rows never travel through model tokens.
 */

export type DatasetCell = string | number | boolean | null
export type DatasetColumnType = 'number' | 'string' | 'boolean'

export interface DatasetColumn {
  name: string
  type: DatasetColumnType
}

export interface Dataset {
  columns: DatasetColumn[]
  rows: DatasetCell[][]
  /** Row count before the row cap was applied. */
  total: number
  truncated: boolean
}

export const MAX_DATASET_ROWS = 2000
export const MAX_DATASET_COLUMNS = 60
export const MAX_DATASET_BYTES = 512 * 1024

/** Column roles a chart widget can bind to its dataset. */
export interface ChartMapping {
  category?: string
  value?: string | string[]
  x?: string
  y?: string
  size?: string
  series?: string
  source?: string
  target?: string
  open?: string
  high?: string
  low?: string
  close?: string
}

export interface MappedSeries {
  name: string
  data: unknown[]
}

export type MappedData =
  | { kind: 'xy'; categories: string[]; series: { name: string; data: (number | null)[] }[] }
  | { kind: 'items'; items: { name: string; value: number }[] }
  | { kind: 'points'; series: { name: string; data: (number | null)[][] }[] }
  | { kind: 'heat'; x: string[]; y: string[]; values: [number, number, number][] }
  | { kind: 'sankey'; nodes: { name: string }[]; links: { source: string; target: string; value: number }[] }
  | { kind: 'ohlc'; categories: string[]; candles: number[][] }
  | { kind: 'radar'; indicators: { name: string; max: number }[]; series: { name: string; value: number[] }[] }
  | { kind: 'box'; categories: string[]; rows: number[][] }
  | { kind: 'parallel'; indicators: { name: string; max: number }[]; rows: number[][] }
  | { kind: 'raw'; value: unknown }

// ---------------------------------------------------------------------------
// Delimited text (CSV / TSV / semicolon / pipe)
// ---------------------------------------------------------------------------

function detectDelimiter(text: string): string {
  const firstLine = text.slice(0, text.indexOf('\n') >= 0 ? text.indexOf('\n') : text.length)
  let best = ','
  let bestCount = 0
  for (const candidate of [',', '\t', ';', '|']) {
    const count = firstLine.split(candidate).length - 1
    if (count > bestCount) {
      best = candidate
      bestCount = count
    }
  }
  return best
}

function splitDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false

  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"'
          index++
        } else quoted = false
      } else {
        field += char
      }
    } else if (char === '"') {
      quoted = true
    } else if (char === delimiter) {
      row.push(field)
      field = ''
    } else if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (char !== '\r') {
      field += char
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ''))
}

function inferColumnType(values: string[]): DatasetColumnType {
  const filled = values.map((value) => value.trim()).filter((value) => value !== '')
  if (filled.length === 0) return 'string'

  let numbers = 0
  let booleans = 0
  for (const value of filled) {
    if (Number.isFinite(Number(value))) numbers++
    else if (/^(true|false)$/i.test(value)) booleans++
  }

  if (numbers / filled.length >= 0.8) return 'number'
  if (booleans / filled.length >= 0.8) return 'boolean'
  return 'string'
}

function toCell(value: string, type: DatasetColumnType): DatasetCell {
  const text = value.trim()
  if (text === '') return null
  if (type === 'number') {
    const n = Number(text)
    return Number.isFinite(n) ? n : text
  }
  if (type === 'boolean') {
    if (/^true$/i.test(text)) return true
    if (/^false$/i.test(text)) return false
    return text
  }
  return text
}

/** Parses CSV/TSV text. The first non-empty row is the header. */
export function parseDelimited(input: string, delimiter?: string): Dataset {
  const text = input.replace(/^\uFEFF/, '')
  const table = splitDelimited(text, delimiter ?? detectDelimiter(text))
  if (table.length === 0) return { columns: [], rows: [], total: 0, truncated: false }

  const header = table[0]
    .map((cell, index) => cell.trim() || `col${index + 1}`)
    .slice(0, MAX_DATASET_COLUMNS)
  const body = table.slice(1)
  const types = header.map((_, index) => inferColumnType(body.map((row) => row[index] ?? '')))
  const columns: DatasetColumn[] = header.map((name, index) => ({ name, type: types[index] }))
  const total = body.length
  const rows = body
    .slice(0, MAX_DATASET_ROWS)
    .map((cells) => columns.map((column, index) => toCell(cells[index] ?? '', column.type)))

  return { columns, rows, total, truncated: total > rows.length }
}

// ---------------------------------------------------------------------------
// JSON sources
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function inferValueType(values: unknown[]): DatasetColumnType {
  const filled = values.filter((value) => value !== null && value !== undefined)
  if (filled.length === 0) return 'string'
  const numbers = filled.filter((value) => typeof value === 'number' || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)))).length
  const booleans = filled.filter((value) => typeof value === 'boolean' || (typeof value === 'string' && /^(true|false)$/i.test(value))).length
  if (numbers / filled.length >= 0.8) return 'number'
  if (booleans / filled.length >= 0.8) return 'boolean'
  return 'string'
}

function coerceValue(value: unknown, type: DatasetColumnType): DatasetCell {
  if (value === null || value === undefined) return null
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
  if (typeof value === 'string') return toCell(value, type)
  return JSON.stringify(value)
}

function fromObjectRows(items: Record<string, unknown>[]): Dataset {
  const names: string[] = []
  for (const item of items) {
    for (const key of Object.keys(item)) {
      if (names.length < MAX_DATASET_COLUMNS && !names.includes(key)) names.push(key)
    }
  }

  const sample = items.slice(0, 100)
  const columns: DatasetColumn[] = names.map((name) => ({
    name,
    type: inferValueType(sample.map((item) => item[name])),
  }))
  const total = items.length
  const rows = items
    .slice(0, MAX_DATASET_ROWS)
    .map((item) => columns.map((column) => coerceValue(item[column.name], column.type)))

  return { columns, rows, total, truncated: total > rows.length }
}

function fromCellRows(table: unknown[][]): Dataset {
  const width = Math.min(MAX_DATASET_COLUMNS, table.reduce((max, row) => Math.max(max, row.length), 0))
  if (width === 0) return { columns: [], rows: [], total: 0, truncated: false }

  const first = table[0].slice(0, width)
  const hasHeader =
    table.length > 1 &&
    first.every((cell) => typeof cell === 'string' && cell.trim() !== '') &&
    table.slice(1).some((row) => row.some((cell) => typeof cell !== 'string'))

  const header = hasHeader ? first.map((cell, index) => String(cell).trim() || `col${index + 1}`) : Array.from({ length: width }, (_, index) => `col${index + 1}`)
  const body = hasHeader ? table.slice(1) : table
  const types = header.map((_, index) => inferValueType(body.map((row) => row[index])))
  const columns: DatasetColumn[] = header.map((name, index) => ({ name, type: types[index] }))
  const total = body.length
  const rows = body
    .slice(0, MAX_DATASET_ROWS)
    .map((cells) => columns.map((column, index) => coerceValue(cells[index], column.type)))

  return { columns, rows, total, truncated: total > rows.length }
}

function fromColumnObject(object: Record<string, unknown>): Dataset {
  const names = Object.keys(object).slice(0, MAX_DATASET_COLUMNS)
  const columns: DatasetColumn[] = names.map((name) => ({
    name,
    type: inferValueType(Array.isArray(object[name]) ? (object[name] as unknown[]) : [object[name]]),
  }))
  const length = names.reduce((max, name) => Math.max(max, Array.isArray(object[name]) ? (object[name] as unknown[]).length : 1), 0)
  const total = length
  const rows = Array.from({ length: Math.min(length, MAX_DATASET_ROWS) }, (_, index) =>
    columns.map((column) => {
      const value = object[column.name]
      return Array.isArray(value) ? coerceValue(value[index], column.type) : index === 0 ? coerceValue(value, column.type) : null
    }),
  )

  return { columns, rows, total, truncated: total > rows.length }
}

/** Walks a dot / bracket path such as `data.items[0].rows`. */
export function extractPath(value: unknown, path: string): unknown {
  const tokens: (string | number)[] = []
  for (const segment of path.replace(/^\$?\.?/, '').split('.')) {
    if (segment === '') continue
    const pattern = /([^[\]]+)|\[(\d+)\]/g
    let match: RegExpExecArray | null
    while ((match = pattern.exec(segment)) !== null) {
      if (match[1] !== undefined) tokens.push(match[1])
      else tokens.push(Number(match[2]))
    }
  }

  let current: unknown = value
  for (const token of tokens) {
    if (typeof token === 'number') {
      if (!Array.isArray(current)) return undefined
      current = current[token]
    } else {
      if (!isRecord(current)) return undefined
      current = current[token]
    }
    if (current === undefined) return undefined
  }
  return current
}

/** Normalizes an already-tabular object (`{ columns, rows }`). */
export function normalizeDataset(value: unknown): Dataset | undefined {
  if (!isRecord(value)) return undefined
  const rawColumns = value.columns
  const rawRows = value.rows
  if (!Array.isArray(rawColumns) || !Array.isArray(rawRows)) return undefined

  const names: DatasetColumn[] = rawColumns.slice(0, MAX_DATASET_COLUMNS).map((column, index): DatasetColumn => {
    if (typeof column === 'string') return { name: column.trim() || `col${index + 1}`, type: 'string' }
    if (isRecord(column)) {
      const name = typeof column.name === 'string' ? column.name : `col${index + 1}`
      const rawType = column.type
      const type: DatasetColumnType = rawType === 'number' || rawType === 'boolean' || rawType === 'string' ? rawType : 'string'
      return { name, type }
    }
    return { name: `col${index + 1}`, type: 'string' }
  })

  const rows = rawRows
    .slice(0, MAX_DATASET_ROWS)
    .map((row) => {
      if (Array.isArray(row)) return names.map((column, index) => coerceValue(row[index], column.type))
      if (isRecord(row)) return names.map((column) => coerceValue(row[column.name], column.type))
      return names.map(() => null)
    })

  return { columns: names, rows, total: rawRows.length, truncated: rawRows.length > rows.length }
}

/** Parses JSON into a dataset: object rows, cell rows, column objects or a tabular object. */
export function datasetFromJson(value: unknown, path?: string): Dataset | undefined {
  let target = path ? extractPath(value, path) : value
  if (isRecord(target) && target.dataset !== undefined) target = target.dataset
  if (target === undefined || target === null) return undefined

  if (Array.isArray(target)) {
    if (target.length === 0) return { columns: [], rows: [], total: 0, truncated: false }
    if (target.every((item) => isRecord(item))) return fromObjectRows(target as Record<string, unknown>[])
    if (target.every((item) => Array.isArray(item))) return fromCellRows(target as unknown[][])
    return fromCellRows(target.map((item) => [item]))
  }

  if (isRecord(target)) {
    const tabular = normalizeDataset(target)
    if (tabular) return tabular
    const arrays = Object.values(target).some((item) => Array.isArray(item))
    return arrays ? fromColumnObject(target) : fromObjectRows([target])
  }

  return undefined
}

export function datasetSummary(dataset: Dataset): string {
  const parts = [`${dataset.total} row${dataset.total === 1 ? '' : 's'}`, `${dataset.columns.length} column${dataset.columns.length === 1 ? '' : 's'}`]
  if (dataset.truncated) parts.push(`showing the first ${dataset.rows.length}`)
  return parts.join(' × ').replace(' × showing', ' (showing') + (dataset.truncated ? ')' : '')
}

// ---------------------------------------------------------------------------
// Mapping a dataset onto chart roles
// ---------------------------------------------------------------------------

function columnIndex(dataset: Dataset, name: string | undefined): number {
  if (!name) return -1
  return dataset.columns.findIndex((column) => column.name === name)
}

function cellText(row: DatasetCell[], index: number): string {
  const value = row[index]
  if (value === null || value === undefined) return ''
  return String(value)
}

function cellNumber(row: DatasetCell[], index: number): number | null {
  const value = row[index]
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (value === null || value === undefined) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function numericIndexes(dataset: Dataset, exclude: number[] = []): number[] {
  return dataset.columns
    .map((column, index) => ({ column, index }))
    .filter(({ column, index }) => column.type === 'number' && !exclude.includes(index))
    .map(({ index }) => index)
}

function stringIndexes(dataset: Dataset, exclude: number[] = []): number[] {
  return dataset.columns
    .map((column, index) => ({ column, index }))
    .filter(({ column, index }) => column.type !== 'number' && !exclude.includes(index))
    .map(({ index }) => index)
}

function firstString(dataset: Dataset, exclude: number[] = []): number {
  const index = stringIndexes(dataset, exclude)[0]
  return index ?? 0
}

function resolveColumns(dataset: Dataset, value: string | string[] | undefined): number[] {
  if (value === undefined) return []
  const names = Array.isArray(value) ? value : [value]
  return names.map((name) => columnIndex(dataset, name)).filter((index) => index >= 0)
}

function stdev(values: number[]): number {
  if (values.length === 0) return 0
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length)
}

export type ChartDataKind = 'line' | 'area' | 'scatter' | 'pie' | 'radar' | 'heat' | 'gauge' | 'sankey' | 'ohlc' | 'box' | 'parallel'

/**
 * Reshapes a dataset for a chart family. Missing roles fall back to the first
 * label column plus every numeric column, which is the common CSV shape.
 */
export function mapDataset(kind: ChartDataKind, dataset: Dataset, map: ChartMapping = {}): MappedData {
  switch (kind) {
    case 'line':
    case 'area': {
      const category = columnIndex(dataset, map.category)
      const categoryIndex = category >= 0 ? category : firstString(dataset)
      const explicit = resolveColumns(dataset, map.value)
      const valueIndexes = explicit.length > 0 ? explicit : numericIndexes(dataset, [categoryIndex])
      const indexes = valueIndexes.length > 0 ? valueIndexes : [0]
      return {
        kind: 'xy',
        categories: dataset.rows.map((row) => cellText(row, categoryIndex)),
        series: indexes.map((index) => ({
          name: dataset.columns[index]?.name ?? `#${index + 1}`,
          data: dataset.rows.map((row) => cellNumber(row, index)),
        })),
      }
    }
    case 'scatter': {
      const xIndex = columnIndex(dataset, map.x) >= 0 ? columnIndex(dataset, map.x) : numericIndexes(dataset)[0] ?? 0
      const yIndex = columnIndex(dataset, map.y) >= 0 ? columnIndex(dataset, map.y) : numericIndexes(dataset, [xIndex])[0] ?? xIndex
      const x = dataset.columns[xIndex]?.name ?? 'x'
      const y = dataset.columns[yIndex]?.name ?? 'y'
      return {
        kind: 'points',
        series: [
          {
            name: `${x} / ${y}`,
            data: dataset.rows
              .map((row) => [cellNumber(row, xIndex), cellNumber(row, yIndex)])
              .filter((point): point is [number, number] => point[0] !== null && point[1] !== null),
          },
        ],
      }
    }
    case 'pie':
    case 'gauge': {
      const nameIndex = columnIndex(dataset, map.category) >= 0 ? columnIndex(dataset, map.category) : firstString(dataset)
      const valueIndex = columnIndex(dataset, typeof map.value === 'string' ? map.value : undefined)
      const numeric = valueIndex >= 0 ? [valueIndex] : numericIndexes(dataset, [nameIndex])
      const index = numeric[0] ?? 0
      const items = dataset.rows
        .map((row, ordinal) => ({ name: cellText(row, nameIndex) || `#${ordinal + 1}`, value: cellNumber(row, index) }))
        .filter((item): item is { name: string; value: number } => item.value !== null)
      return { kind: 'items', items }
    }
    case 'radar': {
      const labelIndex = firstString(dataset)
      const valueIndexes = numericIndexes(dataset, [labelIndex])
      const indexes = valueIndexes.length > 0 ? valueIndexes : numericIndexes(dataset)
      const max = (index: number) => Math.max(1, ...dataset.rows.map((row) => cellNumber(row, index) ?? 0)) * 1.1
      return {
        kind: 'radar',
        indicators: indexes.map((index) => ({ name: dataset.columns[index]?.name ?? `#${index + 1}`, max: max(index) })),
        series: dataset.rows.map((row, ordinal) => ({
          name: cellText(row, labelIndex) || `#${ordinal + 1}`,
          value: indexes.map((index) => cellNumber(row, index) ?? 0),
        })),
      }
    }
    case 'heat': {
      const xIndex = columnIndex(dataset, map.x) >= 0 ? columnIndex(dataset, map.x) : firstString(dataset)
      const yIndex = columnIndex(dataset, map.y) >= 0 ? columnIndex(dataset, map.y) : stringIndexes(dataset, [xIndex])[0] ?? 0
      const valueIndex = columnIndex(dataset, typeof map.value === 'string' ? map.value : undefined)
      const index = valueIndex >= 0 ? valueIndex : numericIndexes(dataset)[0] ?? 0
      const x: string[] = []
      const y: string[] = []
      const values: [number, number, number][] = []
      for (const row of dataset.rows) {
        const xLabel = cellText(row, xIndex)
        const yLabel = cellText(row, yIndex)
        const value = cellNumber(row, index)
        if (value === null) continue
        if (!x.includes(xLabel)) x.push(xLabel)
        if (!y.includes(yLabel)) y.push(yLabel)
        values.push([x.indexOf(xLabel), y.indexOf(yLabel), value])
      }
      return { kind: 'heat', x, y, values }
    }
    case 'sankey': {
      const sourceIndex = columnIndex(dataset, map.source) >= 0 ? columnIndex(dataset, map.source) : firstString(dataset)
      const targetIndex = columnIndex(dataset, map.target) >= 0 ? columnIndex(dataset, map.target) : stringIndexes(dataset, [sourceIndex])[0] ?? 0
      const valueIndex = columnIndex(dataset, typeof map.value === 'string' ? map.value : undefined)
      const index = valueIndex >= 0 ? valueIndex : numericIndexes(dataset)[0] ?? 0
      const nodes: { name: string }[] = []
      const links: { source: string; target: string; value: number }[] = []
      for (const row of dataset.rows) {
        const source = cellText(row, sourceIndex)
        const target = cellText(row, targetIndex)
        const value = cellNumber(row, index)
        if (!source || !target || value === null) continue
        if (!nodes.some((node) => node.name === source)) nodes.push({ name: source })
        if (!nodes.some((node) => node.name === target)) nodes.push({ name: target })
        links.push({ source, target, value })
      }
      return { kind: 'sankey', nodes, links }
    }
    case 'ohlc': {
      const categoryIndex = columnIndex(dataset, map.category) >= 0 ? columnIndex(dataset, map.category) : firstString(dataset)
      const order = [map.open, map.high, map.low, map.close]
      const fallback = numericIndexes(dataset)
      const indexes = order.map((name, ordinal) => (columnIndex(dataset, name) >= 0 ? columnIndex(dataset, name) : fallback[ordinal] ?? fallback[0] ?? 0))
      const candles: number[][] = []
      const categories: string[] = []
      for (const row of dataset.rows) {
        const candle = indexes.map((index) => cellNumber(row, index))
        if (candle.some((value) => value === null)) continue
        candles.push(candle as number[])
        categories.push(cellText(row, categoryIndex))
      }
      return { kind: 'ohlc', categories, candles }
    }
    case 'box': {
      const categoryIndex = firstString(dataset)
      const indexes = numericIndexes(dataset, [categoryIndex])
      const rows = dataset.rows
        .map((row) => indexes.map((index) => cellNumber(row, index)))
        .filter((values): values is number[] => values.length >= 5 && values.every((value) => value !== null))
        .map((values) => values.slice(0, 5))
      return { kind: 'box', categories: dataset.rows.map((row) => cellText(row, categoryIndex)), rows }
    }
    case 'parallel': {
      const labelIndex = firstString(dataset)
      const indexes = numericIndexes(dataset, [labelIndex])
      return {
        kind: 'parallel',
        indicators: indexes.map((index) => ({
          name: dataset.columns[index]?.name ?? `#${index + 1}`,
          max: Math.max(1, ...dataset.rows.map((row) => cellNumber(row, index) ?? 0)) * 1.1,
        })),
        rows: dataset.rows.map((row) => indexes.map((index) => cellNumber(row, index) ?? 0)),
      }
    }
  }
}

/** Quick numeric spread, used by the table/stat fallbacks. */
export function columnRange(dataset: Dataset, index: number): { min: number; max: number; sd: number } {
  const values = dataset.rows.map((row) => cellNumber(row, index)).filter((value): value is number => value !== null)
  if (values.length === 0) return { min: 0, max: 0, sd: 0 }
  return { min: Math.min(...values), max: Math.max(...values), sd: Number(stdev(values).toFixed(2)) }
}
