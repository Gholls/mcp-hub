import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMcpServer, type AppHtmlResolver } from '../shared/mcp/server.ts'

const withHtml: AppHtmlResolver = async () => '<!doctype html><html><body>ok</body></html>'

type DatasetShape = {
  columns: Array<{ name: string; type: string }>
  rows: unknown[][]
  total: number
  truncated: boolean
}

type DatasetResult = {
  content: Array<{ type: 'text'; text: string }>
  structuredContent?: {
    dataset?: DatasetShape
    columns?: DatasetShape['columns']
    preview?: boolean
    source?: string
  }
  _meta?: { ui?: { resourceUri?: string } }
}

const open: Array<{ client: Client; server: ReturnType<typeof createMcpServer> }> = []

afterEach(async () => {
  vi.unstubAllGlobals()
  while (open.length) {
    const { client, server } = open.pop()!
    await client.close().catch(() => undefined)
    await server.close().catch(() => undefined)
  }
})

async function setup() {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const server = createMcpServer('https://mcp.gholl.com', withHtml)
  const client = new Client({ name: 'test-client', version: '1.0.0' })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  open.push({ client, server })
  return { client }
}

function stubFetch(body: string, status = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.startsWith('https://cloudflare-dns.com/dns-query')) {
        return new Response(JSON.stringify({ Status: 0, Answer: [{ type: 1, data: '93.184.216.34' }] }), {
          headers: { 'content-type': 'application/dns-json' },
        })
      }
      return new Response(body, { status, headers: { 'content-type': 'text/csv' } })
    }),
  )
}

async function call(client: Client, args: Record<string, unknown>): Promise<DatasetResult> {
  return (await client.callTool({ name: 'dataset', arguments: args })) as unknown as DatasetResult
}

describe('dataset MCP tool', () => {
  it('is discoverable and points at its UI resource', async () => {
    const { client } = await setup()
    const { tools } = await client.listTools()
    const tool = tools.find((item) => item.name === 'dataset')
    expect(tool).toBeDefined()
    expect(tool?._meta).toMatchObject({ ui: { resourceUri: 'ui://gholl/dataset' } })
    expect(tool?.inputSchema.properties).toHaveProperty('url')
  })

  it('parses pasted CSV into typed columns', async () => {
    const { client } = await setup()
    const result = await call(client, { csv: 'name,value\nA,1\nB,2' })
    expect(result.structuredContent?.dataset?.columns).toEqual([
      { name: 'name', type: 'string' },
      { name: 'value', type: 'number' },
    ])
    expect(result.structuredContent?.dataset?.rows).toEqual([
      ['A', 1],
      ['B', 2],
    ])
    expect(result.structuredContent?.preview).toBe(false)
    expect(result.structuredContent?.source).toBe('csv')
    expect(result.content[0]?.text).toContain('2 rows × 2 columns')
  })

  it('reads a JSON payload through a path', async () => {
    const { client } = await setup()
    const result = await call(client, {
      json: { data: { items: [{ x: 1 }, { x: 2 }] } },
      path: 'data.items',
    })
    expect(result.structuredContent?.dataset?.columns).toEqual([{ name: 'x', type: 'number' }])
    expect(result.structuredContent?.dataset?.rows).toEqual([[1], [2]])
  })

  it('previews long datasets and returns everything when full is set', async () => {
    const { client } = await setup()
    const csv = ['n', ...Array.from({ length: 50 }, (_, index) => String(index))].join('\n')

    const preview = await call(client, { csv })
    expect(preview.structuredContent?.preview).toBe(true)
    expect(preview.structuredContent?.dataset?.rows).toHaveLength(40)
    expect(preview.structuredContent?.dataset?.total).toBe(50)

    const full = await call(client, { csv, full: true })
    expect(full.structuredContent?.preview).toBe(false)
    expect(full.structuredContent?.dataset?.rows).toHaveLength(50)
  })

  it('applies the row limit and flags truncation', async () => {
    const { client } = await setup()
    const result = await call(client, { csv: 'n\n1\n2\n3\n4', limit: 2 })
    expect(result.structuredContent?.dataset?.rows).toHaveLength(2)
    expect(result.structuredContent?.dataset?.truncated).toBe(true)
    expect(result.content[0]?.text).toContain('showing the first 2')
  })

  it('fetches a CSV URL through the SSRF guard', async () => {
    stubFetch('region,orders\nNA,10\nEU,20')
    const { client } = await setup()
    const result = await call(client, { url: 'https://data.example.com/sales.csv' })
    expect(result.structuredContent?.source).toBe('https://data.example.com/sales.csv')
    expect(result.structuredContent?.dataset?.rows).toEqual([
      ['NA', 10],
      ['EU', 20],
    ])
  })

  it('rejects empty input, non-tabular JSON and failed fetches', async () => {
    const { client } = await setup()
    await expect(client.callTool({ name: 'dataset', arguments: {} })).rejects.toThrow(/Provide url, csv or json/i)
    await expect(client.callTool({ name: 'dataset', arguments: { json: 42 } })).rejects.toThrow(/Provide url, csv or json/i)

    stubFetch('nope', 500)
    await expect(
      client.callTool({ name: 'dataset', arguments: { url: 'https://data.example.com/broken.csv' } }),
    ).rejects.toThrow(/Fetch failed: HTTP 500/)
  })
})
