import { describe, expect, it } from 'vitest'
import {
  columnRange,
  datasetFromJson,
  datasetSummary,
  extractPath,
  MAX_DATASET_COLUMNS,
  MAX_DATASET_ROWS,
  mapDataset,
  normalizeDataset,
  parseDelimited,
  type Dataset,
} from '../shared/calc/dataset.ts'

function table(columns: [string, 'number' | 'string' | 'boolean'][], rows: (string | number | boolean | null)[][]): Dataset {
  return { columns: columns.map(([name, type]) => ({ name, type })), rows, total: rows.length, truncated: false }
}

describe('parseDelimited', () => {
  it('reads a header and infers column types', () => {
    const dataset = parseDelimited('name,score\nAda,95\nLin,88')
    expect(dataset.columns).toEqual([
      { name: 'name', type: 'string' },
      { name: 'score', type: 'number' },
    ])
    expect(dataset.rows).toEqual([
      ['Ada', 95],
      ['Lin', 88],
    ])
    expect(dataset.truncated).toBe(false)
  })

  it('handles quoted fields, escaped quotes and CRLF', () => {
    const dataset = parseDelimited('name,note\r\n"Ada, L.","said ""hi"""\r\nBo,plain\r\n')
    expect(dataset.rows[0]).toEqual(['Ada, L.', 'said "hi"'])
    expect(dataset.rows[1]).toEqual(['Bo', 'plain'])
  })

  it('auto-detects tab-separated input', () => {
    const dataset = parseDelimited('a\tb\n1\t2\n3\t4')
    expect(dataset.columns.map((column) => column.name)).toEqual(['a', 'b'])
    expect(dataset.rows).toEqual([
      [1, 2],
      [3, 4],
    ])
  })

  it('names empty headers and fills missing cells with null', () => {
    const dataset = parseDelimited('a,,c\n1,,3\n4')
    expect(dataset.columns.map((column) => column.name)).toEqual(['a', 'col2', 'c'])
    expect(dataset.rows[1]).toEqual([4, null, null])
  })

  it('caps rows and flagged truncation', () => {
    const lines = ['n', ...Array.from({ length: MAX_DATASET_ROWS + 5 }, (_, index) => String(index))]
    const dataset = parseDelimited(lines.join('\n'))
    expect(dataset.rows).toHaveLength(MAX_DATASET_ROWS)
    expect(dataset.total).toBe(MAX_DATASET_ROWS + 5)
    expect(dataset.truncated).toBe(true)
  })

  it('returns an empty dataset for empty or whitespace input', () => {
    expect(parseDelimited('')).toEqual({ columns: [], rows: [], total: 0, truncated: false })
    expect(parseDelimited('  \n\n ')).toEqual({ columns: [], rows: [], total: 0, truncated: false })
  })
})

describe('datasetFromJson', () => {
  it('reads arrays of objects', () => {
    const dataset = datasetFromJson([
      { region: 'NA', orders: 10 },
      { region: 'EU', orders: 20 },
    ])
    expect(dataset?.columns).toEqual([
      { name: 'region', type: 'string' },
      { name: 'orders', type: 'number' },
    ])
    expect(dataset?.rows).toEqual([
      ['NA', 10],
      ['EU', 20],
    ])
  })

  it('reads cell rows with a header row', () => {
    const dataset = datasetFromJson([
      ['month', 'revenue'],
      ['Jan', 12],
      ['Feb', 18],
    ])
    expect(dataset?.columns.map((column) => column.name)).toEqual(['month', 'revenue'])
    expect(dataset?.rows).toEqual([
      ['Jan', 12],
      ['Feb', 18],
    ])
  })

  it('reads column-oriented objects', () => {
    const dataset = datasetFromJson({ name: ['a', 'b'], value: [1, 2] })
    expect(dataset?.columns.map((column) => column.name)).toEqual(['name', 'value'])
    expect(dataset?.rows).toEqual([
      ['a', 1],
      ['b', 2],
    ])
  })

  it('unwraps a `dataset` property and reads a path', () => {
    const payload = { data: { items: [{ x: 1 }, { x: 2 }] } }
    expect(extractPath(payload, 'data.items[1].x')).toBe(2)
    const unwrapped = datasetFromJson({ dataset: { columns: ['a'], rows: [[1]] } })
    expect(unwrapped?.rows).toEqual([[1]])
    const pathed = datasetFromJson(payload, 'data.items')
    expect(pathed?.rows).toEqual([[1], [2]])
  })

  it('handles empty arrays and unusable values', () => {
    expect(datasetFromJson([])).toEqual({ columns: [], rows: [], total: 0, truncated: false })
    expect(datasetFromJson(42)).toBeUndefined()
    expect(datasetFromJson(null)).toBeUndefined()
    expect(datasetFromJson('hello')).toBeUndefined()
  })
})

describe('normalizeDataset', () => {
  it('accepts string or object columns and object rows', () => {
    const dataset = normalizeDataset({ columns: ['a', { name: 'b', type: 'number' }], rows: [{ a: 'x', b: '3' }, ['y', 4]] })
    expect(dataset?.columns).toEqual([
      { name: 'a', type: 'string' },
      { name: 'b', type: 'number' },
    ])
    expect(dataset?.rows).toEqual([
      ['x', 3],
      ['y', 4],
    ])
  })

  it('rejects non-tabular objects', () => {
    expect(normalizeDataset({ columns: ['a'] })).toBeUndefined()
    expect(normalizeDataset({ rows: [] })).toBeUndefined()
    expect(normalizeDataset('nope')).toBeUndefined()
  })

  it('caps the column count', () => {
    const columns = Array.from({ length: MAX_DATASET_COLUMNS + 10 }, (_, index) => `c${index}`)
    const dataset = normalizeDataset({ columns, rows: [columns.map(() => 1)] })
    expect(dataset?.columns).toHaveLength(MAX_DATASET_COLUMNS)
  })
})

describe('mapDataset', () => {
  const sales = table(
    [
      ['month', 'string'],
      ['revenue', 'number'],
      ['cost', 'number'],
    ],
    [
      ['Jan', 120, 80],
      ['Feb', 180, 110],
      ['Mar', 150, 95],
    ],
  )

  it('maps line/area data from the label column and numeric columns', () => {
    const mapped = mapDataset('line', sales)
    expect(mapped.kind).toBe('xy')
    if (mapped.kind !== 'xy') return
    expect(mapped.categories).toEqual(['Jan', 'Feb', 'Mar'])
    expect(mapped.series.map((series) => series.name)).toEqual(['revenue', 'cost'])
    expect(mapped.series[0]?.data).toEqual([120, 180, 150])
  })

  it('honours an explicit value mapping', () => {
    const mapped = mapDataset('area', sales, { category: 'month', value: 'cost' })
    expect(mapped.kind).toBe('xy')
    if (mapped.kind !== 'xy') return
    expect(mapped.series).toHaveLength(1)
    expect(mapped.series[0]?.data).toEqual([80, 110, 95])
  })

  it('maps pie and gauge data to name/value items', () => {
    const mapped = mapDataset('pie', sales, { category: 'month', value: 'revenue' })
    expect(mapped).toEqual({
      kind: 'items',
      items: [
        { name: 'Jan', value: 120 },
        { name: 'Feb', value: 180 },
        { name: 'Mar', value: 150 },
      ],
    })
    expect(mapDataset('gauge', sales, { value: 'cost' }).kind).toBe('items')
  })

  it('maps scatter x/y pairs and drops nulls', () => {
    const dataset = table(
      [
        ['x', 'number'],
        ['y', 'number'],
      ],
      [
        [1, 2],
        [3, 4],
      ],
    )
    const mapped = mapDataset('scatter', dataset, { x: 'x', y: 'y' })
    expect(mapped).toEqual({ kind: 'points', series: [{ name: 'x / y', data: [[1, 2], [3, 4]] }] })
  })

  it('maps heatmap cells to x/y axes', () => {
    const dataset = table(
      [
        ['day', 'string'],
        ['hour', 'string'],
        ['hits', 'number'],
      ],
      [
        ['Mon', '09', 3],
        ['Mon', '10', 5],
        ['Tue', '09', 7],
      ],
    )
    const mapped = mapDataset('heat', dataset, { x: 'day', y: 'hour', value: 'hits' })
    expect(mapped).toEqual({
      kind: 'heat',
      x: ['Mon', 'Tue'],
      y: ['09', '10'],
      values: [
        [0, 0, 3],
        [0, 1, 5],
        [1, 0, 7],
      ],
    })
  })

  it('maps sankey links and collects unique nodes', () => {
    const dataset = table(
      [
        ['from', 'string'],
        ['to', 'string'],
        ['value', 'number'],
      ],
      [
        ['ad', 'web', 4],
        ['web', 'paid', 3],
      ],
    )
    const mapped = mapDataset('sankey', dataset, { source: 'from', target: 'to', value: 'value' })
    expect(mapped).toEqual({
      kind: 'sankey',
      nodes: [{ name: 'ad' }, { name: 'web' }, { name: 'paid' }],
      links: [
        { source: 'ad', target: 'web', value: 4 },
        { source: 'web', target: 'paid', value: 3 },
      ],
    })
  })

  it('maps OHLC rows from explicit columns', () => {
    const dataset = table(
      [
        ['day', 'string'],
        ['o', 'number'],
        ['h', 'number'],
        ['l', 'number'],
        ['c', 'number'],
      ],
      [
        ['Mon', 10, 14, 9, 12],
        ['Tue', 12, 15, 11, 13],
      ],
    )
    const mapped = mapDataset('ohlc', dataset, { category: 'day', open: 'o', high: 'h', low: 'l', close: 'c' })
    expect(mapped).toEqual({
      kind: 'ohlc',
      categories: ['Mon', 'Tue'],
      candles: [
        [10, 14, 9, 12],
        [12, 15, 11, 13],
      ],
    })
  })

  it('maps radar and parallel rows across numeric columns', () => {
    const dataset = table(
      [
        ['model', 'string'],
        ['speed', 'number'],
        ['quality', 'number'],
      ],
      [
        ['A', 80, 90],
        ['B', 70, 95],
      ],
    )
    const radar = mapDataset('radar', dataset)
    expect(radar.kind).toBe('radar')
    if (radar.kind !== 'radar') return
    expect(radar.indicators.map((indicator) => indicator.name)).toEqual(['speed', 'quality'])
    expect(radar.series[0]?.value).toEqual([80, 90])

    const parallel = mapDataset('parallel', dataset)
    expect(parallel.kind).toBe('parallel')
    if (parallel.kind !== 'parallel') return
    expect(parallel.rows).toEqual([
      [80, 90],
      [70, 95],
    ])
  })

  it('maps boxplot rows from at least five numeric columns', () => {
    const dataset = table(
      [
        ['team', 'string'],
        ['min', 'number'],
        ['q1', 'number'],
        ['med', 'number'],
        ['q3', 'number'],
        ['max', 'number'],
      ],
      [['A', 1, 2, 3, 4, 5]],
    )
    const mapped = mapDataset('box', dataset)
    expect(mapped).toEqual({ kind: 'box', categories: ['A'], rows: [[1, 2, 3, 4, 5]] })
  })

  it('summarizes a dataset and computes column ranges', () => {
    expect(datasetSummary(sales)).toBe('3 rows × 3 columns')
    expect(columnRange(sales, 1)).toEqual({ min: 120, max: 180, sd: 24.49 })
    const truncated: Dataset = { ...sales, total: 10, truncated: true }
    expect(datasetSummary(truncated)).toBe('10 rows × 3 columns (showing the first 3)')
  })
})
