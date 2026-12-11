import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { SKILLS } from '../shared/skills.ts'
import {
  getSkillResult,
  listSkills,
  listSkillsResult,
  readSkillFile,
  skillMarkdownUri,
} from '../shared/mcp/skills.ts'
import { createMcpServer } from '../shared/mcp/server.ts'
import { handleMcpRequest } from '../shared/mcp/handler.ts'
import { buildDiscoveryDocument } from '../shared/mcp/discovery.ts'

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

const open: Array<{ client: Client; server: ReturnType<typeof createMcpServer> }> = []

afterEach(async () => {
  while (open.length) {
    const { client, server } = open.pop()!
    await client.close().catch(() => undefined)
    await server.close().catch(() => undefined)
  }
})

async function connect() {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const server = createMcpServer('https://mcp.gholl.com', async () => undefined)
  const client = new Client({ name: 'skills-test', version: '1.0.0' })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  open.push({ client, server })
  return client
}

function post(body: unknown): Request {
  return new Request('https://mcp.gholl.com/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify(body),
  })
}

describe('skill definitions', () => {
  it('ships a SKILL.md whose frontmatter matches the catalog', () => {
    for (const skill of SKILLS) {
      const markdown = skill.files.find((file) => file.path === 'SKILL.md')
      expect(markdown, skill.name).toBeTruthy()
      const text = markdown?.content ?? ''
      expect(text.startsWith('---\n')).toBe(true)
      expect(text).toContain(`name: ${skill.name}`)
      expect(text).toContain(`description: ${skill.description}`)
      expect(text.replace(/^---[\s\S]*?---/, '').trim().length).toBeGreaterThan(200)
    }
  })

  it('uses unique skill names and unique file paths inside a skill', () => {
    expect(new Set(SKILLS.map((skill) => skill.name)).size).toBe(SKILLS.length)
    for (const skill of SKILLS) {
      const paths = skill.files.map((file) => file.path)
      expect(new Set(paths).size, skill.name).toBe(paths.length)
    }
  })
})

describe('skills catalog', () => {
  it('lists every skill with sha256 digests and byte sizes', async () => {
    const entries = await listSkills()
    expect(entries.map((entry) => entry.uri)).toEqual(SKILLS.map((skill) => skillMarkdownUri(skill.name)))

    for (const entry of entries) {
      const skill = SKILLS.find((item) => item.name === entry.frontmatter.name)
      expect(skill).toBeTruthy()
      expect(entry.resources.length).toBe(skill?.files.length)
      for (const resource of entry.resources) {
        const file = skill?.files.find((item) => `skill://${skill.name}/${item.path}` === resource.uri)
        expect(file, resource.uri).toBeTruthy()
        expect(resource.digest).toBe(`sha256:${sha256(file?.content ?? '')}`)
        expect(resource.size).toBe(Buffer.byteLength(file?.content ?? '', 'utf8'))
      }
    }
  })

  it('returns list results with caching metadata', async () => {
    const result = await listSkillsResult()
    expect(result.resultType).toBe('complete')
    expect(result.cacheScope).toBe('public')
    expect(result.ttlMs).toBeGreaterThan(0)
    expect((result.skills as unknown[]).length).toBe(SKILLS.length)
  })

  it('gets one skill by its SKILL.md uri and rejects unknown uris', async () => {
    const skill = SKILLS[0]
    const result = await getSkillResult(skillMarkdownUri(skill.name))
    expect((result?.skill as { uri: string }).uri).toBe(skillMarkdownUri(skill.name))
    expect(await getSkillResult('skill://missing/SKILL.md')).toBeUndefined()
  })

  it('reads skill files and rejects paths outside the catalog', () => {
    const file = readSkillFile('skill://compose-dashboard/references/chart-shapes.md')
    expect(file?.file.path).toBe('references/chart-shapes.md')
    expect(file?.file.content).toContain('candlestick')
    expect(readSkillFile('skill://compose-dashboard/../secret.md')).toBeUndefined()
    expect(readSkillFile('skill://compose-dashboard/nope.md')).toBeUndefined()
  })
})

describe('skills over MCP', () => {
  it('advertises the extension and serves skill resources', async () => {
    const client = await connect()
    expect(client.getServerCapabilities()?.extensions).toMatchObject({
      'io.modelcontextprotocol/skills': {},
    })

    const resources = await client.listResources()
    const uris = resources.resources.map((resource) => resource.uri)
    for (const skill of SKILLS) {
      expect(uris).toContain(skillMarkdownUri(skill.name))
      for (const file of skill.files) {
        expect(uris).toContain(`skill://${skill.name}/${file.path}`)
      }
    }

    const read = await client.readResource({ uri: skillMarkdownUri('compose-dashboard') })
    expect(read.contents[0]?.mimeType).toBe('text/markdown')
    expect(String(read.contents[0]?.text)).toContain('name: compose-dashboard')
  })

  it('answers skills/list over the HTTP handler', async () => {
    const response = await handleMcpRequest(post({ jsonrpc: '2.0', id: 'a', method: 'skills/list', params: {} }))
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      id: string
      result: { skills: { uri: string; resources: unknown[] }[]; cacheScope: string }
    }
    expect(body.id).toBe('a')
    expect(body.result.cacheScope).toBe('public')
    expect(body.result.skills.map((skill) => skill.uri)).toContain(skillMarkdownUri('compose-dashboard'))
    expect(body.result.skills[0]?.resources.length).toBeGreaterThan(0)
  })

  it('answers skills/get and reports unknown uris as invalid params', async () => {
    const ok = await handleMcpRequest(
      post({ jsonrpc: '2.0', id: 2, method: 'skills/get', params: { uri: skillMarkdownUri('style-echarts') } }),
    )
    const okBody = (await ok.json()) as { result: { skill: { uri: string; frontmatter: { name: string } } } }
    expect(okBody.result.skill.frontmatter.name).toBe('style-echarts')

    const missing = await handleMcpRequest(
      post({ jsonrpc: '2.0', id: 3, method: 'skills/get', params: { uri: 'skill://nope/SKILL.md' } }),
    )
    const missingBody = (await missing.json()) as { error: { code: number } }
    expect(missingBody.error.code).toBe(-32602)
  })

  it('leaves non-skills requests to the MCP transport', async () => {
    const request = post({ jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} })
    const response = await handleMcpRequest(request)
    const body = (await response.json()) as { result?: { tools?: unknown[] } }
    expect(body.result?.tools?.length).toBeGreaterThan(0)
  })
})

describe('discovery document', () => {
  it('advertises skills and their files', () => {
    const document = buildDiscoveryDocument()
    expect(document.capabilities.extensions).toMatchObject({ 'io.modelcontextprotocol/skills': {} })
    expect(document.skills.map((skill) => skill.name).sort()).toEqual(SKILLS.map((skill) => skill.name).sort())
    expect(document.skills[0]?.files).toContain('skill://compose-dashboard/SKILL.md')
  })
})
