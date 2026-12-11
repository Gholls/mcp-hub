/** SEP-2640 Skills extension: catalog entries, digests and resource mapping. */
import { SKILLS, type SkillDefinition, type SkillFile } from '../skills.ts'

export const SKILLS_EXTENSION = 'io.modelcontextprotocol/skills'
export const SKILL_URI_PREFIX = 'skill://'
export const SKILL_MIME_TYPE = 'text/markdown'
export const SKILL_CACHE_TTL_MS = 300_000

export interface SkillEntry {
  uri: string
  frontmatter: Record<string, unknown>
  resources: { uri: string; digest: string; size: number }[]
}

export function skillFileUri(name: string, path: string): string {
  return `${SKILL_URI_PREFIX}${name}/${path}`
}

export function skillMarkdownUri(name: string): string {
  return skillFileUri(name, 'SKILL.md')
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength
}

function splitSkill(directory: string): { name: string; path: string } | undefined {
  if (!directory.startsWith(SKILL_URI_PREFIX)) return undefined
  const rest = directory.slice(SKILL_URI_PREFIX.length)
  const slash = rest.indexOf('/')
  if (slash <= 0) return undefined
  return { name: rest.slice(0, slash), path: rest.slice(slash + 1) }
}

let cachedEntries: Promise<SkillEntry[]> | undefined

async function buildEntry(skill: SkillDefinition): Promise<SkillEntry> {
  const resources = await Promise.all(
    skill.files.map(async (file) => ({
      uri: skillFileUri(skill.name, file.path),
      digest: `sha256:${await sha256Hex(file.content)}`,
      size: byteLength(file.content),
    })),
  )

  return {
    uri: skillMarkdownUri(skill.name),
    frontmatter: { name: skill.name, description: skill.description },
    resources,
  }
}

export function listSkills(): Promise<SkillEntry[]> {
  cachedEntries ??= Promise.all(SKILLS.map(buildEntry)).catch((error: unknown) => {
    cachedEntries = undefined
    throw error
  })
  return cachedEntries
}

export function skillDefinition(name: string): SkillDefinition | undefined {
  return SKILLS.find((skill) => skill.name === name)
}

export function readSkillFile(uri: string): { skill: SkillDefinition; file: SkillFile } | undefined {
  const parsed = splitSkill(uri)
  if (!parsed) return undefined
  const skill = skillDefinition(parsed.name)
  const file = skill?.files.find((entry) => entry.path === parsed.path)
  return skill && file ? { skill, file } : undefined
}

/** Resource descriptors for `resources/list`; content is served by `resources/read`. */
export function skillResources(): {
  uri: string
  name: string
  description: string
  mimeType: string
}[] {
  return SKILLS.flatMap((skill) => {
    const markdown = skillMarkdownUri(skill.name)
    return skill.files.map((file) => ({
      uri: skillFileUri(skill.name, file.path),
      name: file.path === 'SKILL.md' ? skill.name : `${skill.name}/${file.path}`,
      description: file.path === 'SKILL.md' ? skill.description : `Supporting file for the ${skill.name} skill.`,
      mimeType: SKILL_MIME_TYPE,
      ...(file.path === 'SKILL.md' ? { _meta: { skills: { uri: markdown } } } : {}),
    }))
  })
}

export async function listSkillsResult(): Promise<Record<string, unknown>> {
  return {
    resultType: 'complete',
    skills: await listSkills(),
    ttlMs: SKILL_CACHE_TTL_MS,
    cacheScope: 'public',
  }
}

export async function getSkillResult(uri: string): Promise<Record<string, unknown> | undefined> {
  const entries = await listSkills()
  const skill = entries.find((entry) => entry.uri === uri)
  if (!skill) return undefined
  return { resultType: 'complete', skill, ttlMs: SKILL_CACHE_TTL_MS, cacheScope: 'public' }
}
