import { afterEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMcpServer, type AppHtmlResolver } from '../shared/mcp/server.ts'

const withHtml: AppHtmlResolver = async () => '<!doctype html><html><body>ok</body></html>'

type Widget = {
  id: string
  type: string
  chart?: string
  title?: string
  x: number
  y: number
  w: number
  h: number
  data?: unknown
}

type CockpitResult = {
  content: Array<{ type: 'text'; text: string }>
  structuredContent?: {
    dashboard?: { title?: string; cols: number; rowHeight: number; gap: number; widgets: Widget[] }
    widgetCount?: number
    demo?: boolean
  }
  _meta?: { ui?: { resourceUri?: string } }
}

const open: Array<{ client: Client; server: ReturnType<typeof createMcpServer> }> = []

afterEach(async () => {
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

async function call(client: Client, args: Record<string, unknown>): Promise<CockpitResult> {
  return (await client.callTool({ name: 'data-cockpit', arguments: args })) as unknown as CockpitResult
}

describe('data-cockpit MCP tool', () => {
  it('is discoverable and points at its UI resource', async () => {
    const { client } = await setup()
    const { tools } = await client.listTools()
    const tool = tools.find((item) => item.name === 'data-cockpit')
    expect(tool).toBeDefined()
    expect(tool?._meta).toMatchObject({ ui: { resourceUri: 'ui://gholl/data-cockpit' } })
    expect(tool?.inputSchema.properties).toHaveProperty('widgets')
  })

  it('falls back to the locale demo dashboard', async () => {
    const { client } = await setup()
    const en = await call(client, {})
    expect(en.structuredContent?.demo).toBe(true)
    expect(en.structuredContent?.widgetCount).toBe(11)
    expect(en.structuredContent?.dashboard?.title).toBe('Operations Cockpit')
    expect(en.content[0]?.text).toContain('widgets')

    const zh = await call(client, { locale: 'zh' })
    expect(zh.structuredContent?.dashboard?.title).toBe('运营驾驶舱')
  })

  it('normalizes supplied widgets and summarizes them', async () => {
    const { client } = await setup()
    const result = await call(client, {
      title: 'Ops',
      widgets: [
        { type: 'stat', title: 'Revenue', value: 42, x: 0, y: 0, w: 3, h: 2 },
        { type: 'chart', chart: 'bar', x: 3, y: 0, w: 6, h: 4, data: { categories: ['a'], series: [{ name: 'S', data: [1] }] } },
      ],
    })
    const dashboard = result.structuredContent?.dashboard
    expect(result.structuredContent?.demo).toBe(false)
    expect(result.structuredContent?.widgetCount).toBe(2)
    expect(dashboard?.title).toBe('Ops')
    expect(dashboard?.widgets.map((widget) => widget.type)).toEqual(['stat', 'chart'])
    expect(dashboard?.widgets[1]).toMatchObject({ chart: 'bar', x: 3, w: 6 })
    expect(result.content[0]?.text).toBe('“Ops”: 2 widgets (1 chart, 1 KPI) on a 12-column grid.')
  })

  it('flows widgets without explicit positions', async () => {
    const { client } = await setup()
    const result = await call(client, { cols: 6, widgets: [{ type: 'stat', value: 1 }, { type: 'stat', value: 2 }] })
    expect(result.structuredContent?.dashboard?.widgets.map((widget) => [widget.x, widget.y])).toEqual([
      [0, 0],
      [3, 0],
    ])
  })

  it('accepts a JSON string spec', async () => {
    const { client } = await setup()
    const result = await call(client, {
      dashboard: JSON.stringify({ title: 'From string', cols: 8, widgets: [{ type: 'stat', value: 1 }] }),
    })
    expect(result.structuredContent?.dashboard?.title).toBe('From string')
    expect(result.structuredContent?.dashboard?.cols).toBe(8)
  })
})
