/**
 * Agent Skills served over MCP (SEP-2640). Each skill is a small directory —
 * a `SKILL.md` plus optional reference files — exposed under `skill://<name>/…`
 * and enumerated with `skills/list` / `skills/get`.
 */
export interface SkillFile {
  path: string
  content: string
}

export interface SkillDefinition {
  name: string
  description: string
  files: SkillFile[]
}

function frontmatter(fields: Record<string, string>, body: string): string {
  const lines = Object.entries(fields).map(([key, value]) => `${key}: ${value}`)
  return `---\n${lines.join('\n')}\n---\n\n${body.trim()}\n`
}

const COMPOSE_DASHBOARD_BODY = `# Compose a Data Cockpit

Build a dashboard that answers a question, not one that shows every chart the
renderer can draw. The \`data-cockpit\` tool draws the cards; this skill decides
what goes in them.

## Workflow

1. Write down the 3–5 questions the dashboard must answer, in the order a
   reader would ask them (headline → trend → breakdown → detail).
2. Map each question to one card. Choose the chart kind by the *question and
   the data shape*, using the selection table below — not by habit.
3. Lay out top-down: a KPI row, then the main trend, then breakdowns, then
   detail tables and one note. Keep the grid to 2–4 columns' worth of visual
   variety per band.
4. Add one \`markdown\` card with what changed, what to watch, or the definition
   of a metric. Every dashboard needs one piece of prose.
5. Verify before returning: no two adjacent charts share a type, every KPI has
   \`delta\` and (for a trend) \`spark\`, tables are ≤ 6 columns, and every chart
   title names the question it answers.

## Chart selection

| Question | Use | Data shape |
| --- | --- | --- |
| How did it change over time? | \`area\` (1–2 series), \`line\` (several series) | \`{categories, series:[{name,data}]}\` |
| Which category leads? | \`bar\` (ranked, ≤ 12 bars) | same as line |
| What is the mix? | \`donut\` (≤ 6 slices), \`pie\` (≤ 5) | \`{items:[{name,value}]}\` |
| How close to target? | \`gauge\` + \`min\`/\`max\` | \`{items:[{name,value}]}\` |
| Where do two measures correlate? | \`scatter\` | \`{points:[[x,y]]}\` |
| When is it busy? | \`heatmap\` | \`{x:[], y:[], values:[[xi,yi,v]]}\` |
| How do options compare on dimensions? | \`radar\` | \`{indicators:[], series:[{name,value:[]}]}\` |
| Where do users drop off? | \`funnel\` | \`{items:[{name,value}]}\` |
| How does flow split? | \`sankey\` | \`{nodes:[], links:[{source,target,value}]}\` |
| How is it composed, nested? | \`treemap\` / \`sunburst\` | \`{items:[{name,value,children?}]}\` |
| What are the relationships? | \`graph\` | \`{nodes:[], links:[{source,target,value}]}\` |
| What is the hierarchy? | \`tree\` | \`{items:[...]}\` or \`{tree:{...}}\` |
| What is the daily range? | \`candlestick\` | \`{categories:[], candles:[[open,close,low,high]]}\` |
| How is the distribution spread? | \`boxplot\` | \`{categories:[], rows:[[min,q1,median,q3,max]]}\` |
| Which option wins across many axes? | \`parallel\` | \`{indicators:[], rows:[[]]}\` |

Every card below is optional: one strong trend beats six half-filled charts.
When the data only supports 3 kinds, use 3 kinds and say so in the note.

## Layout defaults

- 12-column grid. KPI row: four \`stat\` cards at \`w:3, h:2\`.
- Main trend: \`w:8, h:5\`; a secondary breakdown at \`w:4\` beside it.
- Detail table: \`w:4–6, h:4\`; note: \`w:4, h:3\`.
- Never exceed 12 widgets; prefer 6–10.
- Give the hero chart more height (\`h:5\`) than the supporting cards (\`h:4\`).

## Stats that read well

- \`value\` is the only large number in a card: keep it short (\`1.28M\`, \`99.2\`).
- \`prefix\`/\`unit\` carry the currency and the measure; don't repeat them in \`title\`.
- \`delta\` is a percentage change, signed; pair it with \`spark\` (2–48 points) so
  the trend is visible without another chart.
- Title the stat with the metric, not the query (\`Revenue\`, not \`Sum of amount\`).

## Fetching data

Inline data is for small, final numbers. For anything live, set
\`source: { tool, args, path }\` on the widget so the card calls another MCP tool
(\`dataset\`, \`statistics\`, …) at render time. The card renders data returned in
\`structuredContent\`; \`path\` selects a nested field such as \`dataset\`.

## Anti-patterns

- Six bar charts with different colors — same shape repeated is not variety.
- A pie chart with 12 slices; a radar with 8 axes; a gauge with no target.
- KPI cards with no delta/spark, or a wall of numbers with no prose.
- A chart whose title is the column name instead of the question.
- Inline datasets larger than a few dozen rows — use \`source\` instead.

Open \`references/chart-shapes.md\` for ready-to-copy JSON for every kind.
`

const CHART_SHAPES = `# Chart data shapes

\`data-cockpit\` accepts each widget's \`data\` in the shapes below. All of them can
also come from \`source\` (an MCP tool call) instead of inlining.

## xy — line, area, bar
\`\`\`json
{ "categories": ["Jan", "Feb", "Mar"],
  "series": [{ "name": "Revenue", "data": [120, 180, 150] },
             { "name": "Cost", "data": [80, 110, 95] }] }
\`\`\`
Prefer 1–3 series. A flat table with a category column and numeric columns is
also accepted and mapped automatically.

## scatter
\`\`\`json
{ "points": [[12, 40], [18, 52], [25, 61]] }
\`\`\`
\`{ "series": [{ "name": "A", "data": [[x, y]] }] }\` adds a legend.

## items — pie, donut, funnel, treemap, sunburst
\`\`\`json
{ "items": [{ "name": "Direct", "value": 420 },
            { "name": "Search", "value": 310 }] }
\`\`\`
Treemap and sunburst also accept \`children\` on each item for nesting.

## gauge
\`\`\`json
{ "items": [{ "name": "Uptime", "value": 99.2 }] }
\`\`\`
Set the range on the widget: \`{ "min": 95, "max": 100 }\`.

## heatmap
\`\`\`json
{ "x": ["Mon", "Tue"], "y": ["AM", "PM"],
  "values": [[0, 0, 12], [1, 0, 9], [0, 1, 42], [1, 1, 38]] }
\`\`\`
\`values\` entries are \`[xIndex, yIndex, value]\`.

## radar
\`\`\`json
{ "indicators": ["Accuracy", "Speed", "Cost"],
  "series": [{ "name": "Model A", "value": [82, 74, 55] },
             { "name": "Model B", "value": [76, 90, 72] }] }
\`\`\`
Indicators may be objects with a \`max\`: \`{ "name": "Speed", "max": 120 }\`.

## sankey and graph
\`\`\`json
{ "nodes": ["Visit", "Signup", "Pay"],
  "links": [{ "source": "Visit", "target": "Signup", "value": 420 },
            { "source": "Signup", "target": "Pay", "value": 96 }] }
\`\`\`

## tree
\`\`\`json
{ "items": [{ "name": "Root", "value": 100,
              "children": [{ "name": "A", "value": 60 }] }] }
\`\`\`
\`{ "tree": { "name": "Root", "children": [] } }\` passes raw ECharts tree data.

## candlestick
\`\`\`json
{ "categories": ["Mon", "Tue"],
  "candles": [[100, 108, 97, 110], [108, 104, 101, 109]] }
\`\`\`
Each candle is \`[open, close, low, high]\`; \`rows\` is an accepted alias.

## boxplot
\`\`\`json
{ "categories": ["A", "B"],
  "rows": [[12, 18, 24, 31, 40], [9, 14, 19, 23, 28]] }
\`\`\`
Each row is \`[min, Q1, median, Q3, max]\`.

## parallel
\`\`\`json
{ "indicators": ["Speed", "Cost", "Quality"],
  "rows": [[80, 40, 90], [65, 70, 75]] }
\`\`\`
Indicators may be objects with a \`max\`.
`

const POLISH_ECHARTS_BODY = `# Style an ECharts option

Use this when a chart goes to the standalone \`echarts\` tool (an arbitrary
ECharts option) rather than \`data-cockpit\`.

## Baseline

- Keep the option self-contained: no external images, fonts or data URLs.
  The card runs under a deny-all CSP, so remote assets simply do not load.
- Let the card theme the option: it already fills text, axis, tooltip, legend
  and gauge/radar colors for dark and light hosts. Set only what is specific
  to your chart.
- Aim for 5–12 categories or points per series; slice long series or aggregate.
- One message per chart. If you need a second question, draw a second chart.

## Readable defaults

- \`grid: { containLabel: true }\` with comfortable padding; never clip labels.
- 1–3 series in \`line\`/\`area\`/\`bar\`; use \`legend\` only when \`series.length > 1\`.
- \`tooltip: { confine: true }\` so it never leaves the card.
- Gauge: always give a \`min\`/\`max\` range; an unbounded gauge is meaningless.
- Radar: keep \`splitNumber\` at 4–5 and ≤ 6 axes.
- Heatmap: cap the color scale to real data bounds; add a readable \`visualMap\`.

## Common mistakes

- Copying an ECharts demo with hard-coded dark colors — it breaks on light hosts.
- \`series[].type\` values outside the supported set (the card reports them).
- \`xAxis.type: "category"\` without data, or \`series[].data\` longer than the
  category list.
- \`grid\` paddings of 0 combined with long axis labels.
- Pie charts with more than 6 slices, or labels overlapping at small sizes.
`

export const SKILLS: SkillDefinition[] = [
  {
    name: 'compose-dashboard',
    description:
      'Design a readable, non-repetitive Data Cockpit: pick chart kinds by question and data shape, sequence cards, and keep the grid legible.',
    files: [
      {
        path: 'SKILL.md',
        content: frontmatter(
          {
            name: 'compose-dashboard',
            description:
              'Design a readable, non-repetitive Data Cockpit: pick chart kinds by question and data shape, sequence cards, and keep the grid legible.',
          },
          COMPOSE_DASHBOARD_BODY,
        ),
      },
      { path: 'references/chart-shapes.md', content: CHART_SHAPES },
    ],
  },
  {
    name: 'style-echarts',
    description:
      'Style a standalone ECharts option for the echarts card: theme-safe colors, readable defaults, and CSP-safe, self-contained options.',
    files: [
      {
        path: 'SKILL.md',
        content: frontmatter(
          {
            name: 'style-echarts',
            description:
              'Style a standalone ECharts option for the echarts card: theme-safe colors, readable defaults, and CSP-safe, self-contained options.',
          },
          POLISH_ECHARTS_BODY,
        ),
      },
    ],
  },
]
