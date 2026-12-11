import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import {
  CallToolRequestSchema,
  ErrorCode,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { createUIResource } from '@mcp-ui/server'
import { TOOLS, getTool } from '../tools.ts'
import { SITE_ORIGIN, type ToolMeta } from '../types.ts'
import { estimateVram, type Precision, type KvPrecision } from '../calc/vram.ts'
import { describeCron, nextRuns, parseCron } from '../calc/cron.ts'
import { testRegex } from '../calc/regex.ts'
import { parseJson, summarizeJsonLd } from '../calc/jsonld.ts'
import { summarize, synthesizeSeries } from '../calc/uptime.ts'
import { computeBazi, type Gender } from '../calc/bazi.ts'
import { decodeJwt } from '../calc/jwt.ts'
import { HASH_ALGORITHMS, hashText, type HashAlgorithm } from '../calc/hash.ts'
import { analyzeColor, parseColor, scaleColor } from '../calc/color.ts'
import { boardToText, gameState, rcToCoord } from '../calc/gomoku.ts'
import {
  SUPPORTED_ECHARTS_TYPES,
  parseOption,
  summarizeOption,
  unsupportedChartTypes,
} from '../calc/echarts.ts'
import {
  defaultParams,
  features as graphFeatures,
  getFamily,
  substitutedLatex,
} from '../calc/grapher.ts'
import { graphLatex, trigFeatures, type AngleUnit, type TrigFunc, type TrigParams } from '../calc/trig.ts'
import { conicEquation, conicFeatures, type ConicType } from '../calc/conic.ts'
import { convertUnits } from '../calc/units.ts'
import { buildBorderRadius, buildBoxShadow, buildGradient, type GradientKind } from '../calc/design.ts'
import { rollDice, sum } from '../calc/dice.ts'
import { CLOCK_ZONES, timeInZone } from '../calc/worldclock.ts'
import { pickOne } from '../calc/random.ts'
import { allBases, bitArray } from '../calc/numbase.ts'
import { determinant, multiply, parseMatrix, transpose } from '../calc/matrix.ts'
import { toChineseMoney, toChineseNumber } from '../calc/chinese-money.ts'
import { CVD_TYPES, simulate } from '../calc/colorblind.ts'
import { compound, loan } from '../calc/finance.ts'
import { passwordStrength } from '../calc/password.ts'
import { decodeResistor } from '../calc/resistor.ts'
import { diffLines, diffStats } from '../calc/difflib.ts'
import { numericColumnIndexes, parseCsv } from '../calc/csv.ts'
import { totp } from '../calc/totp.ts'
import { parseQuiz, scoreQuiz } from '../calc/quiz.ts'
import {
  composeIcon,
  encodePng,
  resampleRgba,
  resolveIconTargets,
  type IconStyle,
  type RgbaImage,
} from '../calc/icon.ts'
import { normalizeNavDirectory } from '../calc/links.ts'
import {
  MAX_DATASET_BYTES,
  MAX_DATASET_ROWS,
  datasetFromJson,
  datasetSummary,
  parseDelimited,
  type Dataset,
} from '../calc/dataset.ts'
import { dashboardSummary, demoDashboard, normalizeDashboard } from '../calc/dashboard.ts'
import { bytesToBase64, decodeImageBytes } from './image-decode.ts'
import { SKILLS_EXTENSION, SKILL_MIME_TYPE, readSkillFile, skillResources } from './skills.ts'
import { fetchPublic, parsePublicUrl } from './ssrf.ts'
import { describe as describeStats, parseNumbers } from '../calc/stats.ts'
import { paletteFrom } from '../calc/palette.ts'
import {
  circleMeasures,
  classifyQuadrilateral,
  polygonArea,
  polygonPerimeter,
  quadrilateralAngles,
  triangleMeasures,
  type Point,
} from '../calc/geometry.ts'

export const SERVER_INFO = { name: 'mcp.gholl.com', version: '0.1.0' } as const

export const UI_URI_PREFIX = 'ui://gholl/'
const RESOURCE_MIME = 'text/html;profile=mcp-app'

/**
 * UI resource metadata (`McpUiResourceMeta`). Widgets are fully self-contained
 * (inline JS/CSS, no external requests), so we declare a deny-all CSP and ask
 * for a visible border.
 */
const RESOURCE_UI_META = {
  ui: {
    prefersBorder: true,
    csp: {
      connectDomains: [],
      resourceDomains: [],
      frameDomains: [],
      baseUriDomains: [],
    },
  },
} as const

export type UiUri = `ui://${string}`

export function resourceUri(toolId: string): UiUri {
  return `${UI_URI_PREFIX}${toolId}`
}

function toolIdFromUri(uri: string): string | undefined {
  return uri.startsWith(UI_URI_PREFIX) ? uri.slice(UI_URI_PREFIX.length) : undefined
}

function embedUrl(origin: string, tool: ToolMeta, args: Record<string, unknown>): string {
  const url = new URL(tool.embedPath, origin)
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined || value === null) continue
    url.searchParams.set(key, String(value))
  }
  return url.toString()
}

function asNumber(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(n) ? n : fallback
}

function asEnum<T extends string>(value: unknown, allowed: T[], fallback: T): T {
  return typeof value === 'string' && (allowed as string[]).includes(value) ? (value as T) : fallback
}

const PROBE_USER_AGENT = 'gholl-mcp-hub/0.1 (+https://mcp.gholl.com/mcp)'

async function fetchJson(url: string): Promise<unknown> {
  const parsed = await parsePublicUrl(url)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetchPublic(parsed, {
      signal: controller.signal,
      headers: { Accept: 'application/ld+json, application/json', 'User-Agent': PROBE_USER_AGENT },
    })
    if (!response.ok) throw new McpError(ErrorCode.InternalError, `Fetch failed: HTTP ${response.status}`)
    const text = await response.text()
    if (text.length > 512 * 1024) throw new McpError(ErrorCode.InvalidParams, 'Response too large (>512KB)')
    try {
      return JSON.parse(text)
    } catch {
      throw new McpError(ErrorCode.InvalidParams, 'Response is not valid JSON')
    }
  } finally {
    clearTimeout(timer)
  }
}

const DATASET_PREVIEW_ROWS = 40
const FETCH_TEXT_TIMEOUT_MS = 10_000

async function fetchText(
  url: string,
  accept: string,
): Promise<{ text: string; contentType: string; truncated: boolean }> {
  const parsed = await parsePublicUrl(url)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TEXT_TIMEOUT_MS)
  try {
    const response = await fetchPublic(parsed, {
      signal: controller.signal,
      headers: { Accept: accept, 'User-Agent': PROBE_USER_AGENT },
    })
    if (!response.ok) throw new McpError(ErrorCode.InvalidParams, `Fetch failed: HTTP ${response.status}`)
    const contentType = response.headers.get('content-type') ?? ''
    const declared = Number(response.headers.get('content-length') ?? '0')
    if (declared > MAX_DATASET_BYTES) {
      throw new McpError(ErrorCode.InvalidParams, `Response too large (>${MAX_DATASET_BYTES} bytes)`)
    }

    const reader = response.body?.getReader()
    if (!reader) {
      const text = await response.text()
      return { text: text.slice(0, MAX_DATASET_BYTES), contentType, truncated: text.length > MAX_DATASET_BYTES }
    }

    const chunks: Uint8Array[] = []
    let size = 0
    let truncated = false
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      chunks.push(value)
      size += value.byteLength
      if (size >= MAX_DATASET_BYTES) {
        truncated = true
        await reader.cancel().catch(() => {})
        break
      }
    }

    const bytes = new Uint8Array(Math.min(size, MAX_DATASET_BYTES))
    let offset = 0
    for (const chunk of chunks) {
      const take = Math.min(chunk.byteLength, bytes.byteLength - offset)
      if (take <= 0) break
      bytes.set(chunk.subarray(0, take), offset)
      offset += take
    }
    return { text: new TextDecoder().decode(bytes), contentType, truncated }
  } finally {
    clearTimeout(timer)
  }
}

const MAX_ICON_TARGETS = 16
const MAX_ICON_SOURCE_BYTES = 8 * 1024 * 1024
const MAX_ICON_OUTPUT_BYTES = 6 * 1024 * 1024

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value.replace(/\s+/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Loads an icon source from a data URI or a public image URL. */
async function loadIconSource(value: unknown): Promise<{ image: RgbaImage; format: 'png' | 'jpeg' } | null> {
  if (typeof value !== 'string' || value.trim() === '') return null
  const input = value.trim()
  let bytes: Uint8Array

  if (input.startsWith('data:')) {
    const comma = input.indexOf(',')
    if (comma < 0) throw new McpError(ErrorCode.InvalidParams, 'Invalid data URI: missing comma separator')
    const meta = input.slice(5, comma)
    if (!/;base64$/i.test(meta)) {
      throw new McpError(ErrorCode.InvalidParams, 'Invalid data URI: only ;base64 payloads are supported')
    }
    const payload = input.slice(comma + 1)
    if (payload.length > Math.ceil((MAX_ICON_SOURCE_BYTES * 4) / 3) + 4) {
      throw new McpError(ErrorCode.InvalidParams, `Image too large (>${MAX_ICON_SOURCE_BYTES / 1024 / 1024} MB)`)
    }
    try {
      bytes = base64ToBytes(payload)
    } catch {
      throw new McpError(ErrorCode.InvalidParams, 'Invalid data URI: malformed base64 payload')
    }
  } else {
    const parsed = await parsePublicUrl(input)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10_000)
    try {
      const response = await fetchPublic(parsed, {
        signal: controller.signal,
        headers: { 'User-Agent': PROBE_USER_AGENT, Accept: 'image/png,image/jpeg,image/*;q=0.8' },
      })
      if (!response.ok) throw new McpError(ErrorCode.InvalidParams, `Fetch failed: HTTP ${response.status}`)
      const buffer = await response.arrayBuffer()
      if (buffer.byteLength > MAX_ICON_SOURCE_BYTES) {
        throw new McpError(
          ErrorCode.InvalidParams,
          `Image too large (>${MAX_ICON_SOURCE_BYTES / 1024 / 1024} MB)`,
        )
      }
      bytes = new Uint8Array(buffer)
    } finally {
      clearTimeout(timer)
    }
  }

  if (bytes.byteLength > MAX_ICON_SOURCE_BYTES) {
    throw new McpError(ErrorCode.InvalidParams, `Image too large (>${MAX_ICON_SOURCE_BYTES / 1024 / 1024} MB)`)
  }
  try {
    const decoded = await decodeImageBytes(bytes)
    return { image: decoded.image, format: decoded.format }
  } catch (error) {
    if (error instanceof McpError) throw error
    const message = error instanceof Error ? error.message : String(error)
    throw new McpError(ErrorCode.InvalidParams, `Could not decode image: ${message}`)
  }
}

function downscaleIconSource(image: RgbaImage, max: number): RgbaImage {
  const longEdge = Math.max(image.width, image.height)
  if (longEdge <= max) return image
  const scale = max / longEdge
  return resampleRgba(
    image,
    Math.max(1, Math.round(image.width * scale)),
    Math.max(1, Math.round(image.height * scale)),
  )
}

/** Server-side computation mirroring the widget logic, so agents get data without rendering. */
async function runTool(toolId: string, args: Record<string, unknown>) {
  switch (toolId) {
    case 'vram-calc': {
      const estimate = estimateVram({
        modelParamsB: asNumber(args.modelParamsB, 7),
        precision: asEnum<Precision>(args.precision, ['fp16', 'int8', 'int4'], 'fp16'),
        contextLength: asNumber(args.contextLength, 8192),
        batchSize: asNumber(args.batchSize, 1),
        kvPrecision: asEnum<KvPrecision>(args.kvPrecision, ['fp16', 'int8'], 'fp16'),
        tensorParallel: asNumber(args.tensorParallel, 1),
      })
      const best = estimate.recommendations.find((r) => r.fits) ?? estimate.recommendations[0]
      const summary = {
        totalVramGB: Number(estimate.totalGB.toFixed(2)),
        breakdown: {
          weightsGB: Number(estimate.weightsGB.toFixed(2)),
          kvCacheGB: Number(estimate.kvCacheGB.toFixed(2)),
          activationsGB: Number(estimate.activationsGB.toFixed(2)),
          overheadGB: Number(estimate.overheadGB.toFixed(2)),
        },
        architecture: estimate.architecture,
        recommendedGpu: best
          ? { name: best.name, count: best.count, totalVramGB: best.totalVramGB, utilization: Number(best.utilization.toFixed(2)) }
          : null,
        commands: estimate.commands,
      }
      return {
        summary: `${summary.totalVramGB} GB VRAM required. Recommended: ${best?.count ?? 1} × ${best?.name ?? 'GPU'}.`,
        structured: summary,
      }
    }
    case 'cron-debugger': {
      const cronExpr = typeof args.cron === 'string' ? args.cron : ''
      const pattern = typeof args.regex === 'string' ? args.regex : ''
      const flags = typeof args.flags === 'string' ? args.flags : 'g'
      const text = typeof args.text === 'string' ? args.text : ''

      const parsed = cronExpr ? parseCron(cronExpr) : undefined
      const description = parsed?.valid ? describeCron(parsed, 'en') : undefined
      const runs = parsed?.valid ? nextRuns(parsed, 5) : []
      const regexResult = pattern ? testRegex(pattern, flags, text) : undefined

      const parts: string[] = []
      if (description) parts.push(description)
      else if (parsed) parts.push(`Invalid cron: ${parsed.error}`)
      if (regexResult) {
        parts.push(
          regexResult.valid
            ? `${regexResult.matches.length} regex match(es): ${regexResult.matches
                .slice(0, 10)
                .map((m) => m.value)
                .join(', ')}`
            : `Invalid regex: ${regexResult.error}`,
        )
      }

      return {
        summary: parts.join(' · ') || 'No input provided.',
        structured: {
          cron: parsed
            ? {
                valid: parsed.valid,
                error: parsed.error,
                description,
                nextRuns: runs.map((d) => d.toISOString()),
              }
            : null,
          regex: regexResult
            ? {
                valid: regexResult.valid,
                error: regexResult.error,
                matches: regexResult.matches.slice(0, 100),
              }
            : null,
        },
      }
    }
    case 'api-uptime': {
      const endpoint = typeof args.endpoint === 'string' ? args.endpoint : ''
      const method = args.method === 'GET' ? 'GET' : 'HEAD'
      const target = await parsePublicUrl(endpoint)

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 8000)
      const startedAt = Date.now()
      let reachable = false
      let status = 0
      try {
        const response = await fetchPublic(target, {
          method,
          signal: controller.signal,
          headers: { 'User-Agent': PROBE_USER_AGENT, Accept: '*/*' },
        })
        status = response.status
        reachable = true
      } catch {
        reachable = false
      } finally {
        clearTimeout(timer)
      }
      const latencyMs = Date.now() - startedAt
      const ok = reachable && status < 400

      const series = synthesizeSeries(target.hostname)
      const stats = summarize(series)
      return {
        summary: reachable
          ? `${target.hostname} is reachable (HTTP ${status}) in ${latencyMs}ms. 24h uptime ${stats.uptimePercent.toFixed(2)}%, avg ${Math.round(stats.avgLatencyMs)}ms.`
          : `${target.hostname} did not respond (timeout or network error).`,
        structured: {
          endpoint: target.toString(),
          method,
          ok,
          reachable,
          status,
          latencyMs,
          checkedAt: new Date().toISOString(),
          uptime24hPercent: Number(stats.uptimePercent.toFixed(2)),
          avgLatencyMs: Math.round(stats.avgLatencyMs),
          p95LatencyMs: Math.round(stats.p95LatencyMs),
          series: series.slice(-24),
        },
      }
    }
    case 'chrono-energy': {
      const birthDate = typeof args.birthDate === 'string' ? args.birthDate : ''
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate)
      if (!match) throw new McpError(ErrorCode.InvalidParams, 'birthDate must be YYYY-MM-DD')
      const birthTime = typeof args.birthTime === 'string' ? args.birthTime : '12:00'
      const timeMatch = /^(\d{1,2}):(\d{2})$/.exec(birthTime)
      const gender: Gender = args.gender === 'female' ? 'female' : 'male'

      const result = computeBazi({
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
        hour: timeMatch ? Number(timeMatch[1]) : 12,
        minute: timeMatch ? Number(timeMatch[2]) : 0,
        gender,
      })

      const pillarText = result.pillars.map((p) => p.ganZhi).join(' ')
      return {
        summary: `Four Pillars: ${pillarText}. Day master ${result.dayMasterGan} (${result.dayMasterElement}), strength ${result.strength}. Favorable elements: ${result.favorable.join(', ')}.`,
        structured: {
          pillars: result.pillars.map((p) => ({ key: p.key, ganZhi: p.ganZhi, gan: p.gan, zhi: p.zhi, ganElement: p.ganElement, zhiElement: p.zhiElement, naYin: p.naYin, tenGodGan: p.tenGodGan })),
          zodiac: result.zodiac,
          dayMaster: { gan: result.dayMasterGan, element: result.dayMasterElement },
          elementCounts: result.elementCounts,
          missing: result.missing,
          strength: result.strength,
          favorable: result.favorable,
          unfavorable: result.unfavorable,
          startLuck: result.startLuck,
          daYun: result.daYun,
        },
      }
    }
    case 'schema-viewer': {
      const source = typeof args.json === 'string' ? args.json : ''
      const url = typeof args.url === 'string' ? args.url : ''

      let value: unknown
      if (url && !source.trim()) {
        value = await fetchJson(url)
      } else if (source.trim()) {
        const result = parseJson(source)
        if (!result.valid) {
          return {
            summary: `Invalid JSON: ${result.error}`,
            structured: { valid: false, error: result.error, errorLine: result.errorLine ?? null },
          }
        }
        value = result.value
      } else {
        throw new McpError(ErrorCode.InvalidParams, 'Provide either `json` or `url`.')
      }

      const summary = summarizeJsonLd(value)
      return {
        summary: summary.looksLikeJsonLd
          ? `Valid JSON-LD. Types: ${summary.types.join(', ') || 'none'}. ${summary.nodeCount} nodes, top-level keys: ${summary.topLevelKeys.join(', ')}.`
          : `Valid JSON (${summary.nodeCount} nodes). Not detected as JSON-LD.`,
        structured: {
          valid: true,
          isJsonLd: summary.looksLikeJsonLd,
          types: summary.types,
          context: summary.context ?? null,
          nodeCount: summary.nodeCount,
          topLevelKeys: summary.topLevelKeys,
          value,
        },
      }
    }
    case 'jwt-decoder': {
      const token = typeof args.token === 'string' ? args.token : ''
      const result = decodeJwt(token)
      if (!result.valid) {
        return {
          summary: `Invalid JWT: ${result.error}`,
          structured: { valid: false, error: result.error },
        }
      }
      const status = result.expired
        ? `expired at ${result.expiresAt}`
        : result.expiresAt
          ? `valid until ${result.expiresAt}`
          : 'no expiry claim'
      return {
        summary: `Decoded JWT (alg ${String(result.header?.alg ?? 'unknown')}), ${status}.`,
        structured: {
          valid: true,
          header: result.header,
          payload: result.payload,
          claims: result.claims,
          expired: result.expired ?? null,
          expiresAt: result.expiresAt ?? null,
          expiresInSeconds: result.expiresInSeconds ?? null,
        },
      }
    }
    case 'hash-generator': {
      const text = typeof args.text === 'string' ? args.text : ''
      const requested = Array.isArray(args.algorithms)
        ? (args.algorithms.filter((a): a is HashAlgorithm =>
            HASH_ALGORITHMS.includes(a as HashAlgorithm),
          ) as HashAlgorithm[])
        : HASH_ALGORITHMS
      const algorithms = requested.length > 0 ? requested : HASH_ALGORITHMS
      const results = await hashText(text, algorithms)
      return {
        summary: results.map((r) => `${r.algorithm}: ${r.hex}`).join('\n'),
        structured: { bytes: new TextEncoder().encode(text).length, hashes: results },
      }
    }
    case 'color-studio': {
      const color = typeof args.color === 'string' ? args.color : ''
      const info = analyzeColor(color)
      if (!info.valid) {
        return { summary: `Invalid color: ${info.error}`, structured: { valid: false, error: info.error } }
      }
      const rgb = parseColor(color)
      const scale = rgb ? scaleColor(rgb, 4) : []
      return {
        summary: `${info.hex} · RGB ${info.rgb?.r},${info.rgb?.g},${info.rgb?.b} · HSL ${info.hsl?.h}°,${info.hsl?.s}%,${info.hsl?.l}%. Contrast vs white ${info.contrastWhite}:1 (${info.aaWhite ? 'AA pass' : 'AA fail'}), vs black ${info.contrastBlack}:1 (${info.aaBlack ? 'AA pass' : 'AA fail'}).`,
        structured: {
          valid: true,
          hex: info.hex,
          rgb: info.rgb,
          hsl: info.hsl,
          luminance: info.luminance,
          contrastWhite: info.contrastWhite,
          contrastBlack: info.contrastBlack,
          wcag: {
            aaWhite: info.aaWhite,
            aaaWhite: info.aaaWhite,
            aaBlack: info.aaBlack,
            aaaBlack: info.aaaBlack,
          },
          bestTextColor: info.bestTextColor,
          scale,
        },
      }
    }
    case 'gomoku': {
      const size = Math.min(19, Math.max(9, Math.round(asNumber(args.size, 15))))
      const moves = typeof args.moves === 'string' ? args.moves : ''
      const humanColor = args.humanColor === 'white' ? 'white' : 'black'
      const state = gameState(moves, size)

      const summary = state.error
        ? `Gomoku: ${state.error}`
        : state.winner
          ? `Gomoku (${size}x${size}) over after ${state.moves.length} moves. Winner: ${state.winner}.`
          : state.isDraw
            ? `Gomoku (${size}x${size}) is a draw after ${state.moves.length} moves.`
            : `Gomoku (${size}x${size}), ${state.moves.length} moves played. Next to move: ${state.nextColor}.`

      return {
        summary,
        structured: {
          size,
          humanColor,
          moves: state.moves.map((mv) => rcToCoord(mv.r, mv.c)),
          nextColor: state.nextColor,
          winner: state.winner,
          isDraw: state.isDraw,
          gameOver: state.gameOver,
          error: state.error ?? null,
          board: boardToText(state.board, state.lastMove),
        },
      }
    }
    case 'echarts': {
      const parsed = parseOption(args.option)
      if (!parsed.option) {
        return { summary: `ECharts: ${parsed.error}`, structured: { error: parsed.error } }
      }
      const info = summarizeOption(parsed.option)
      const types = info.chartTypes.join(', ') || 'unknown'
      const unsupported = unsupportedChartTypes(parsed.option)
      return {
        summary:
          `ECharts chart (${types}) with ${info.seriesCount} series and ${info.points} data points.` +
          (info.title ? ` Title: "${info.title}".` : '') +
          (unsupported.length
            ? ` Warning: ${unsupported.join(', ')} cannot render — supported types are ${SUPPORTED_ECHARTS_TYPES.join(', ')}.`
            : ''),
        structured: {
          title: typeof args.title === 'string' ? args.title : (info.title ?? null),
          subtitle: typeof args.subtitle === 'string' ? args.subtitle : null,
          insights: typeof args.insights === 'string' ? args.insights : null,
          enableInteractivity: args.enableInteractivity !== false,
          chartTypes: info.chartTypes,
          unsupportedChartTypes: unsupported,
          seriesCount: info.seriesCount,
          points: info.points,
          option: parsed.option,
        },
      }
    }
    case 'function-grapher': {
      const family = getFamily(typeof args.family === 'string' ? args.family : 'quadratic')
      if (!family) throw new McpError(ErrorCode.InvalidParams, 'Unknown function family')
      const provided: Record<string, number> = {}
      if (typeof args.params === 'object' && args.params !== null) {
        for (const [key, value] of Object.entries(args.params as Record<string, unknown>)) {
          const n = Number(value)
          if (Number.isFinite(n)) provided[key] = n
        }
      }
      const params = { ...defaultParams(family), ...provided }
      const equation = substitutedLatex(family, params)
      const facts = graphFeatures(family, params)
      return {
        summary:
          `Function graph: ${equation} (${family.label.en}). Features: ` +
          facts.map((f) => `${f.label.en} ${f.latex}`).join('; ') +
          '.',
        structured: {
          family: family.id,
          stage: family.stage,
          params,
          equation,
          features: facts.map((f) => ({ label: f.label.en, value: f.latex })),
        },
      }
    }
    case 'trig-lab': {
      const func: TrigFunc = args.func === 'cos' ? 'cos' : args.func === 'tan' ? 'tan' : 'sin'
      const unit: AngleUnit = args.unit === 'deg' ? 'deg' : 'rad'
      const params: TrigParams = {
        func,
        unit,
        A: asNumber(args.A, 1),
        omega: asNumber(args.omega, 1),
        phi: asNumber(args.phi, 0),
        k: asNumber(args.k, 0),
      }
      const equation = graphLatex(params)
      const facts = trigFeatures(params)
      return {
        summary:
          `Trigonometric graph: ${equation}. ` +
          facts.map((f) => `${f.label.en} ${f.latex}`).join('; ') +
          '.',
        structured: {
          ...params,
          equation,
          features: facts.map((f) => ({ label: f.label.en, value: f.latex })),
        },
      }
    }
    case 'geometry-lab': {
      const shape = args.shape === 'quadrilateral' ? 'quadrilateral' : args.shape === 'circle' ? 'circle' : 'triangle'
      const round = (n: number) => Math.round(n * 100) / 100
      const parsePoints = (): Point[] => {
        const pts = Array.isArray(args.points) ? args.points : []
        const parsed = pts
          .filter((p): p is number[] => Array.isArray(p) && p.length >= 2)
          .map((p) => ({ x: Number(p[0]), y: Number(p[1]) }))
          .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
        return parsed
      }
      if (shape === 'circle') {
        const radius = Math.max(0.1, asNumber(args.radius, 3))
        const m = circleMeasures(radius)
        return {
          summary: `Circle r=${round(m.radius)}: d=${round(m.diameter)}, C=2πr=${round(m.circumference)}, S=πr²=${round(m.area)}.`,
          structured: { shape, ...m },
        }
      }
      const pts = parsePoints()
      if (shape === 'triangle') {
        if (pts.length !== 3) throw new McpError(ErrorCode.InvalidParams, 'triangle needs 3 points')
        const m = triangleMeasures(pts)
        return {
          summary: `Triangle sides a=${round(m.sides[0])}, b=${round(m.sides[1])}, c=${round(m.sides[2])}; angles ${m.angles.map(round).join('°, ')}°; area ${round(m.area)}; perimeter ${round(m.perimeter)}.${m.isRight ? ' Right triangle.' : ''}`,
          structured: { shape, points: pts, ...m, angleSum: round(m.angles.reduce((a, b) => a + b, 0)) },
        }
      }
      if (pts.length !== 4) throw new McpError(ErrorCode.InvalidParams, 'quadrilateral needs 4 points')
      const angles = quadrilateralAngles(pts)
      return {
        summary: `Quadrilateral (${classifyQuadrilateral(pts)}): angles ${angles.map(round).join('°, ')}°; area ${round(polygonArea(pts))}; perimeter ${round(polygonPerimeter(pts))}.`,
        structured: {
          shape,
          points: pts,
          type: classifyQuadrilateral(pts),
          angles,
          area: round(polygonArea(pts)),
          perimeter: round(polygonPerimeter(pts)),
        },
      }
    }
    case 'conic-sections': {
      const requested = typeof args.type === 'string' ? args.type : ''
      const conicTypes: ConicType[] = ['circle', 'ellipse', 'parabola', 'hyperbola']
      if (!conicTypes.includes(requested as ConicType)) {
        throw new McpError(
          ErrorCode.InvalidParams,
          `Unknown conic type "${requested}" — expected one of ${conicTypes.join(', ')}`,
        )
      }
      const type: ConicType = requested as ConicType
      const params = {
        type,
        a: Math.max(0.1, asNumber(args.a, 3)),
        b: Math.max(0.1, asNumber(args.b, 2)),
        p: Math.max(0.1, asNumber(args.p, 2)),
      }
      return {
        summary:
          `${type} conic: ${conicEquation(params)}. ` +
          conicFeatures(params).map((f) => `${f.label.en} ${f.latex}`).join('; ') +
          '.',
        structured: {
          ...params,
          equation: conicEquation(params),
          features: conicFeatures(params).map((f) => ({ label: f.label.en, value: f.latex })),
        },
      }
    }
    case 'unit-converter': {
      const category = typeof args.category === 'string' ? args.category : 'length'
      const value = asNumber(args.value, 1)
      const from = typeof args.from === 'string' ? args.from : ''
      const to = typeof args.to === 'string' ? args.to : ''
      const result = convertUnits(category, value, from, to)
      if (result === null) {
        throw new McpError(ErrorCode.InvalidParams, `Cannot convert ${from} → ${to} in ${category}`)
      }
      const rounded = Math.round(result * 1e6) / 1e6
      return {
        summary: `${value} ${from} = ${rounded} ${to} (${category}).`,
        structured: { category, value, from, to, result: rounded },
      }
    }
    case 'dice-roller': {
      const count = Math.max(1, Math.min(20, Math.round(asNumber(args.count, 2))))
      const sides = Math.max(2, Math.min(100, Math.round(asNumber(args.sides, 6))))
      const values = rollDice(count, sides)
      return {
        summary: `${values.join(', ')} (total ${sum(values)}).`,
        structured: { count, sides, values, total: sum(values) },
      }
    }
    case 'world-clock': {
      const requested = Array.isArray(args.zones) ? (args.zones as unknown[]).map(String) : null
      const zones = requested && requested.length
        ? requested.map((tz) => ({ id: tz, tz }))
        : CLOCK_ZONES.map((z) => ({ id: z.id, tz: z.tz }))
      const times = zones.map((z) => ({ zone: z.id, ...timeInZone(z.tz) }))
      return { summary: times.map((t) => `${t.zone}: ${t.time}`).join(' · '), structured: { times } }
    }
    case 'statistics': {
      const numbers = parseNumbers(typeof args.data === 'string' ? args.data : Array.isArray(args.data) ? args.data.join(' ') : '')
      const stats = describeStats(numbers)
      if (!stats) throw new McpError(ErrorCode.InvalidParams, 'No numbers provided')
      return { summary: `n=${stats.count}, mean=${(Math.round(stats.mean * 100) / 100)}, median=${(Math.round(stats.median * 100) / 100)}, std=${(Math.round(stats.std * 100) / 100)}.`, structured: stats }
    }
    case 'color-palette': {
      const color = typeof args.color === 'string' ? args.color : '#6366f1'
      const palette = paletteFrom(color)
      return { summary: `Palette: ${palette.join(', ')}.`, structured: { base: color, palette } }
    }
    case 'bit-visualizer': {
      const value = Math.max(0, Math.floor(asNumber(args.value, 42)))
      const bits = Math.min(32, Math.max(1, Math.round(asNumber(args.bits, 16))))
      const bases = allBases(String(value), 10, [2, 8, 10, 16]).reduce<Record<string, string>>((acc, b) => {
        acc[b.base === 16 ? 'hex' : b.base === 8 ? 'oct' : b.base === 2 ? 'bin' : 'dec'] = b.value
        return acc
      }, {})
      return { summary: `${value}: ${bases.bin} (bin) · ${bases.hex} (hex).`, structured: { value, bits, ...bases, bitArray: bitArray(value, bits) } }
    }
    case 'matrix-calculator': {
      const a = parseMatrix(typeof args.a === 'string' ? args.a : '')
      const op = args.op === 'transpose' ? 'transpose' : args.op === 'determinant' ? 'determinant' : 'multiply'
      if (op === 'transpose') return { summary: `Transpose computed.`, structured: { matrix: transpose(a) } }
      if (op === 'determinant') {
        const det = determinant(a)
        return { summary: det === null ? 'Not a square matrix.' : `det = ${det}.`, structured: { determinant: det } }
      }
      const product = multiply(a, parseMatrix(typeof args.b === 'string' ? args.b : ''))
      if (!product) throw new McpError(ErrorCode.InvalidParams, 'Matrix dimensions do not match')
      return { summary: `A × B computed.`, structured: { matrix: product } }
    }
    case 'chinese-money': {
      const amount = asNumber(args.amount, 1234.56)
      const upper = toChineseMoney(amount)
      return { summary: `${amount} → ${upper}`, structured: { amount, upper, lower: toChineseNumber(amount) } }
    }
    case 'color-blindness': {
      const color = typeof args.color === 'string' ? args.color : '#e11d48'
      const variants = CVD_TYPES.map((t) => ({ type: t.id, hex: simulate(color, t.id) }))
      return { summary: `${color} → ${variants.map((v) => `${v.type}:${v.hex}`).join(', ')}`, structured: { base: color, variants } }
    }
    case 'random-picker': {
      const items = Array.isArray(args.items) ? (args.items as unknown[]).map(String) : []
      const chosen = pickOne(items)
      if (chosen === undefined) throw new McpError(ErrorCode.InvalidParams, 'No items provided')
      return { summary: `Picked: ${chosen}.`, structured: { chosen, count: items.length } }
    }
    case 'qr-generator': {
      const text = typeof args.text === 'string' ? args.text : 'https://mcp.gholl.com'
      return { summary: `QR code for "${text}" (${text.length} chars) rendered in the card.`, structured: { text } }
    }
    case 'loan-calculator': {
      const r = loan(asNumber(args.principal, 500000), asNumber(args.rate, 4.5), Math.round(asNumber(args.months, 240)))
      return {
        summary: `Monthly ${r.monthly}, total interest ${r.totalInterest}, total paid ${r.totalPaid}.`,
        structured: { monthly: r.monthly, totalInterest: r.totalInterest, totalPaid: r.totalPaid },
      }
    }
    case 'compound-interest': {
      const series = compound(asNumber(args.principal, 10000), asNumber(args.rate, 7), Math.round(asNumber(args.years, 20)), Math.round(asNumber(args.compounds, 12)))
      const final = series[series.length - 1].value
      return { summary: `Final value ${final}.`, structured: { final, series } }
    }
    case 'password-strength': {
      const password = typeof args.password === 'string' ? args.password : ''
      const s = passwordStrength(password)
      return { summary: `Strength ${s.label.en} (score ${s.score}/4, ${s.bits} bits).`, structured: { score: s.score, label: s.label.en, bits: s.bits } }
    }
    case 'resistor-color': {
      const bands = Array.isArray(args.bands) ? (args.bands as unknown[]).map(String) : []
      const r = decodeResistor(bands)
      if (!r) throw new McpError(ErrorCode.InvalidParams, 'Invalid resistor bands')
      return { summary: `${r.formatted}${r.tolerance !== undefined ? ` ±${r.tolerance}%` : ''}`, structured: r }
    }
    case 'text-diff': {
      const lines = diffLines(typeof args.a === 'string' ? args.a : '', typeof args.b === 'string' ? args.b : '')
      const stats = diffStats(lines)
      return { summary: `+${stats.added} −${stats.removed} (${stats.unchanged} unchanged).`, structured: { stats, lines: lines.slice(0, 200) } }
    }
    case 'reaction-test':
    case 'typing-test':
    case 'image-to-base64':
    case 'image-compressor':
    case 'favicon-generator': {
      return { summary: 'Interactive card — runs entirely in the card.', structured: {} }
    }
    case 'csv-chart': {
      const data = parseCsv(typeof args.csv === 'string' ? args.csv : '')
      return {
        summary: `${data.headers.length} columns, ${data.rows.length} rows.`,
        structured: { headers: data.headers, rowCount: data.rows.length, numericColumns: numericColumnIndexes(data) },
      }
    }
    case 'dataset': {
      const url = typeof args.url === 'string' ? args.url.trim() : ''
      const csv = typeof args.csv === 'string' ? args.csv : ''
      const jsonInput = args.json
      const path = typeof args.path === 'string' ? args.path : undefined
      const format = asEnum(args.format, ['auto', 'csv', 'json'], 'auto')
      const limit = Math.min(MAX_DATASET_ROWS, Math.max(1, Math.round(asNumber(args.limit, MAX_DATASET_ROWS))))
      const full = args.full === true

      let dataset: Dataset | undefined
      let sourceTruncated = false
      let source = 'inline'

      if (csv.trim() !== '') {
        const text = csv.length > MAX_DATASET_BYTES ? csv.slice(0, MAX_DATASET_BYTES) : csv
        sourceTruncated = text.length < csv.length
        dataset = parseDelimited(text)
        source = 'csv'
      } else if (jsonInput !== undefined && jsonInput !== null && !(typeof jsonInput === 'string' && jsonInput.trim() === '')) {
        let value: unknown = jsonInput
        if (typeof jsonInput === 'string') {
          try {
            value = JSON.parse(jsonInput)
          } catch {
            throw new McpError(ErrorCode.InvalidParams, 'json must be valid JSON')
          }
        }
        dataset = datasetFromJson(value, path)
        source = 'json'
      } else if (url !== '') {
        const fetched = await fetchText(url, 'text/csv, text/tab-separated-values, application/json, text/plain;q=0.8, */*;q=0.5')
        sourceTruncated = fetched.truncated
        const looksJson = /json/i.test(fetched.contentType) || /^[\s\uFEFF]*[[{]/.test(fetched.text)
        const kind = format === 'auto' ? (looksJson ? 'json' : 'csv') : format
        if (kind === 'json') {
          let value: unknown
          try {
            value = JSON.parse(fetched.text)
          } catch {
            throw new McpError(ErrorCode.InvalidParams, 'Response is not valid JSON')
          }
          dataset = datasetFromJson(value, path)
        } else {
          dataset = parseDelimited(fetched.text)
        }
        source = url
      }

      if (!dataset) throw new McpError(ErrorCode.InvalidParams, 'Provide url, csv or json with a tabular shape')
      if (dataset.columns.length === 0) throw new McpError(ErrorCode.InvalidParams, 'No columns could be parsed from the input')

      const capped: Dataset =
        dataset.rows.length > limit ? { ...dataset, rows: dataset.rows.slice(0, limit), truncated: true } : dataset
      const rows = full ? capped.rows : capped.rows.slice(0, DATASET_PREVIEW_ROWS)
      const preview = !full && rows.length < capped.rows.length
      const result: Dataset = { ...capped, rows, truncated: capped.truncated || sourceTruncated }

      return {
        summary: `${datasetSummary(result)}${preview ? ' · preview' : ''} from ${source}.`,
        structured: { dataset: result, columns: result.columns, preview, source },
      }
    }
    case 'data-cockpit': {
      const locale = args.locale === 'zh' ? 'zh' : 'en'
      const dashboard = normalizeDashboard(args.dashboard ?? args.spec ?? args)
      const resolved = dashboard.widgets.length > 0 ? dashboard : demoDashboard(locale)
      return {
        summary: dashboardSummary(resolved),
        structured: { dashboard: resolved, widgetCount: resolved.widgets.length, demo: dashboard.widgets.length === 0 },
      }
    }
    case 'totp-generator': {
      const secret = typeof args.secret === 'string' ? args.secret : ''
      const digits = Math.min(8, Math.max(6, Math.round(asNumber(args.digits, 6))))
      const period = Math.max(10, Math.round(asNumber(args.period, 30)))
      const code = await totp(secret, Date.now(), digits, period)
      return { summary: `TOTP: ${code}`, structured: { code, digits, period } }
    }
    case 'dns-lookup': {
      const name = (typeof args.name === 'string' ? args.name : '').trim().toLowerCase()
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(name)) throw new McpError(ErrorCode.InvalidParams, 'Invalid domain name')
      const type = typeof args.type === 'string' ? args.type.toUpperCase() : 'A'
      const response = await fetch(
        `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}`,
        { headers: { accept: 'application/dns-json' } },
      )
      const json = (await response.json()) as { Answer?: { name: string; type: number; TTL: number; data: string }[] }
      const answers = json.Answer ?? []
      return { summary: `${answers.length} ${type} record(s) for ${name}.`, structured: { name, type, answers } }
    }
    case 'http-inspector': {
      let target = await parsePublicUrl(typeof args.url === 'string' ? args.url : '')
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 8000)
      try {
        const chain: string[] = []
        for (let hop = 0; hop < 6; hop++) {
          const response = await fetch(target.toString(), { method: 'GET', redirect: 'manual', signal: controller.signal })
          chain.push(target.toString())
          const location = response.headers.get('location')
          if (response.status >= 300 && response.status < 400 && location) {
            // Re-validate every hop: a public URL must not bounce us into private space.
            target = await parsePublicUrl(new URL(location, target).toString())
            continue
          }
          const headers: Record<string, string> = {}
          response.headers.forEach((value, key) => {
            headers[key] = value
          })
          return { summary: `HTTP ${response.status} after ${chain.length} hop(s).`, structured: { status: response.status, chain, headers } }
        }
        return { summary: 'Too many redirects.', structured: { status: 0, chain, headers: {} } }
      } finally {
        clearTimeout(timer)
      }
    }
    case 'quiz': {
      const parsed = parseQuiz(args)
      if (!parsed.quiz) {
        return { summary: `Quiz error: ${parsed.error}`, structured: { error: parsed.error } }
      }
      const max = scoreQuiz(parsed.quiz, {}).max
      return {
        summary: `Quiz "${parsed.quiz.title ?? 'Untitled'}" — ${parsed.quiz.questions.length} question(s), max score ${max}.`,
        structured: { quiz: parsed.quiz, maxScore: max },
      }
    }
    case 'css-effects': {
      const tab = args.tab === 'shadow' ? 'shadow' : args.tab === 'radius' ? 'radius' : 'gradient'
      if (tab === 'shadow') {
        const css = `box-shadow: ${buildBoxShadow({ x: asNumber(args.x, 0), y: asNumber(args.y, 12), blur: asNumber(args.blur, 24), spread: asNumber(args.spread, -6), color: String(args.color ?? '#00000055'), inset: args.inset === true })};`
        return { summary: css, structured: { tab, css } }
      }
      if (tab === 'radius') {
        const css = `border-radius: ${buildBorderRadius(asNumber(args.tl, 24), asNumber(args.tr, 24), asNumber(args.br, 24), asNumber(args.bl, 24))};`
        return { summary: css, structured: { tab, css } }
      }
      const kind: GradientKind = args.kind === 'radial' ? 'radial' : 'linear'
      const css = `background: ${buildGradient(asNumber(args.angle, 135), String(args.from ?? '#6366f1'), String(args.to ?? '#22d3ee'), kind)};`
      return { summary: css, structured: { tab, css } }
    }
    case 'icon-generator': {
      const selection = resolveIconTargets({
        platforms: args.platforms,
        targets: args.targets,
        size: args.size,
      })
      const targets = selection.targets.slice(0, MAX_ICON_TARGETS)
      const style: IconStyle = {
        background:
          typeof args.background === 'string' && args.background.trim() ? args.background.trim() : null,
        padding: asNumber(args.padding, 0),
        radius: asNumber(args.radius, 0),
        fit: args.fit === 'cover' ? 'cover' : 'contain',
      }
      const targetMeta = targets.map((target) => ({
        id: target.id,
        platform: target.platform,
        filename: target.filename,
        size: target.size,
        label: target.label,
      }))
      const base = {
        requestedTargets: selection.targets.length,
        truncated: selection.targets.length > targets.length,
        unknown: selection.unknown,
        targets: targetMeta,
        style,
      }
      const source = await loadIconSource(args.image)
      if (!source) {
        return {
          summary: `Icon generator ready: ${targets.length} target(s) selected${
            selection.unknown.length ? `, ${selection.unknown.length} unknown id(s) ignored` : ''
          }. No image was supplied — open the interactive card to upload one, or call again with "image" set to a PNG/JPEG data URI or a public https image URL.`,
          structured: { ...base, imageProvided: false },
        }
      }
      const maxTarget = Math.max(...targets.map((target) => target.size), 1)
      const prepared = downscaleIconSource(source.image, Math.min(1024, Math.max(maxTarget, 256)))
      const generated: {
        mimeType: 'image/png'
        data: string
        filename: string
        size: number
        platform: string
      }[] = []
      let total = 0
      for (const target of targets) {
        const png = await encodePng(composeIcon(prepared, target, style))
        if (generated.length > 0 && total + png.byteLength > MAX_ICON_OUTPUT_BYTES) break
        generated.push({
          mimeType: 'image/png',
          data: bytesToBase64(png),
          filename: target.filename,
          size: target.size,
          platform: target.platform,
        })
        total += png.byteLength
      }
      return {
        summary: `Generated ${generated.length} ${source.format.toUpperCase()} source icon(s): ${generated
          .map((item) => `${item.filename} (${item.size}×${item.size})`)
          .join(', ')}${
          generated.length < selection.targets.length
            ? ` — ${selection.targets.length - generated.length} skipped (limit ${MAX_ICON_TARGETS} / ${
                MAX_ICON_OUTPUT_BYTES / 1024 / 1024
              } MB)`
            : ''
        }.`,
        structured: {
          ...base,
          imageProvided: true,
          sourceFormat: source.format,
          generated: generated.map((item) => ({
            filename: item.filename,
            size: item.size,
            platform: item.platform,
          })),
        },
        images: generated.map((item) => ({ mimeType: item.mimeType, data: item.data })),
      }
    }
    case 'link-nav': {
      const directory = normalizeNavDirectory(args)
      if (directory.sites.length === 0) {
        return {
          summary:
            'Link directory is empty — pass `sites` as [{ "name": "GitHub", "url": "https://github.com", "description": "Code hosting", "icon": "🐙" }].',
          structured: directory,
        }
      }
      const count = directory.sites.length
      const categoryText = directory.categories.length
        ? ` in ${directory.categories.length} categor${directory.categories.length === 1 ? 'y' : 'ies'}`
        : ''
      const preview = directory.sites.slice(0, 4).map((site) => site.name).join(', ')
      return {
        summary: `Link directory ready: ${count} site${count === 1 ? '' : 's'}${categoryText} — ${preview}${
          count > 4 ? ', …' : ''
        }. The card supports search and opens links in a new tab.`,
        structured: directory,
      }
    }
    default:
      throw new McpError(ErrorCode.MethodNotFound, `Tool not implemented: ${toolId}`)
  }
}

/**
 * Builds the UI resource for a tool.
 *
 * MCP Apps hosts (and `@mcp-ui/client` v7) render the resource's `text` as HTML,
 * so we serve the pre-built single-file widget HTML (`rawHtml`). When it is not
 * available we fall back to an external-URL resource for classic MCP-UI hosts.
 */
function uiContent(
  tool: ToolMeta,
  args: Record<string, unknown>,
  origin: string,
  appHtml?: string,
) {
  const content = appHtml
    ? { type: 'rawHtml' as const, htmlString: appHtml }
    : { type: 'externalUrl' as const, iframeUrl: embedUrl(origin, tool, args) }
  return createUIResource({ uri: resourceUri(tool.id), content, encoding: 'text' })
}

/** Resolves the pre-built single-file HTML for a tool's widget. */
export type AppHtmlResolver = (toolId: string) => Promise<string | undefined>

/**
 * Builds a fresh MCP server. Instances are cheap and the transport is stateless,
 * so a new server is created per HTTP request on Cloudflare's edge.
 *
 * @param origin Origin used for fallback external-URL resources.
 * @param resolveAppHtml Resolver for the widget HTML served via `resources/read`.
 */
export function createMcpServer(
  origin: string = SITE_ORIGIN,
  resolveAppHtml?: AppHtmlResolver,
): Server {
  const server = new Server(SERVER_INFO, {
    capabilities: {
      tools: {},
      resources: {},
      extensions: { [SKILLS_EXTENSION]: {} },
    },
    instructions:
      'Interactive micro-tools by gholl.com. Each tool returns a UI resource that hosts should render as a sandboxed iframe, plus structured content for non-UI clients.',
  })

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map((tool) => ({
      name: tool.id,
      title: tool.name,
      description: tool.mcpDescription,
      inputSchema: tool.inputSchema,
      _meta: { ui: { resourceUri: resourceUri(tool.id) } },
    })),
  }))

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const tool = getTool(request.params.name)
    if (!tool) {
      throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${request.params.name}`)
    }
    const args = (request.params.arguments ?? {}) as Record<string, unknown>
    const toolArgs = args as Record<string, unknown>
    const result = await runTool(tool.id, toolArgs)

    // The UI HTML is served via `resources/read` (the MCP Apps / @mcp-ui v7 flow)
    // rather than inlined here, which keeps tool results small.
    const content: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; data: string; mimeType: string }
    > = [{ type: 'text', text: result.summary }]
    if ('images' in result && Array.isArray(result.images)) {
      for (const image of result.images) {
        content.push({ type: 'image', data: image.data, mimeType: image.mimeType })
      }
    }
    return {
      content,
      structuredContent: result.structured,
      _meta: { ui: { resourceUri: resourceUri(tool.id) } },
    }
  })

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      ...TOOLS.map((tool) => ({
        uri: resourceUri(tool.id),
        name: tool.name,
        description: tool.description.en,
        mimeType: RESOURCE_MIME,
        _meta: RESOURCE_UI_META,
      })),
      ...skillResources(),
    ],
  }))

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const skillFile = readSkillFile(request.params.uri)
    if (skillFile) {
      return {
        contents: [{ uri: request.params.uri, mimeType: SKILL_MIME_TYPE, text: skillFile.file.content }],
      }
    }

    const toolId = toolIdFromUri(request.params.uri)
    const tool = toolId ? getTool(toolId) : undefined
    if (!tool) {
      throw new McpError(ErrorCode.InvalidParams, `Unknown resource: ${request.params.uri}`)
    }
    const html = resolveAppHtml ? await resolveAppHtml(tool.id) : undefined
    const resource = uiContent(tool, {}, origin, html)
    return { contents: [{ ...resource.resource, _meta: RESOURCE_UI_META }] }
  })

  return server
}
