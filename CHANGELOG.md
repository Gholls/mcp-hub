# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- **Gomoku vs the host AI**: a stone now actually lands when the assistant plays. Hosts without `sampling` were told to “reply with only a coordinate”, which the card never saw, so the AI could not move. The card now asks the agent to call the `gomoku` tool again with the full move list, syncs `tool-input` / `tool-result` updates back onto the board (accepting only lists that extend the current position), and publishes the position through `ui/update-model-context` so the next turn starts from the real board. The tool description and `moves` schema document the append-and-call protocol.

### Added

- **Skills over MCP** (`io.modelcontextprotocol/skills`, SEP-2640): the server now serves two Agent Skills — `compose-dashboard` (chart selection, layout recipes, KPI design, plus a `references/chart-shapes.md` file covering all 18 cockpit kinds) and `style-echarts` (theme-safe, CSP-safe option styling). `skills/list` / `skills/get` are answered on `/mcp`, skill files are readable through `resources/read` under `skill://…`, and the extension is advertised in `initialize`, `resources/list` and `/.well-known/mcp.json`.

- **Data Cockpit polish**: the shared chart builder now themes gauge tracks/progress, radar bands and heatmap legends for dark *and* light hosts, with larger type, rounded bars, softer area fills and axis pointers. KPI cards gained an optional `spark` series (rendered as an inline SVG trend), metric cards got an accent hairline and hover state, and tables use zebra rows. The demo dashboard ships sparks for all four KPIs.
- **Host theme adaptation**: widgets now apply the MCP host's `theme`, style variables and fonts through `applyDocumentTheme` / `applyHostStyleVariables` / `applyHostFonts`. A token layer maps the card palette to host colors, and charts switch between light and dark palettes, so cards blend into light hosts while keeping the default dark look on the open web. Every card is covered: hosts that only declare `theme: "light"` without sending style variables get built-in fallback tokens, dark-tuned accent shades are deepened for light surfaces, and SVG chrome (axes, grids, handles, dice pips, the TOTP track, the QR mat) plus ECharts options follow the active theme.
- **Data Cockpit** (`data-cockpit`): compose a multi-widget dashboard on a 12-column grid — 18 chart kinds, KPI stats, tables and notes — with layout separate from data. Widgets can fetch live rows through MCP `tools/call`, so datasets never pass through the conversation.
- **Dataset** (`dataset`): turn a public CSV/JSON URL or pasted data into a typed table preview, parsed server-side behind the SSRF guard (512 KB / 2000 rows / 60 columns).
- **Link Directory** (`link-nav`): turn a site list into a searchable, clickable navigation card — icons (emoji, image URL or data URI), names, descriptions and optional category groups, with a matching MCP tool.
- **Icon Logo Generator** (`icon-generator`): upload one logo and export a complete, platform-ready icon set (web/PWA, iOS, macOS, Android, Windows, Linux) with per-icon and ZIP downloads, plus an MCP path that returns one or many PNG icons from an image data URI or URL.

## [0.1.0] - 2026-09-30

First public release of [mcp-hub](https://mcp.gholl.com) — interactive
micro-tools for humans **and** AI agents.

### Added

- **10 interactive tools**, each exposed as a login-free web playground and as
  MCP tools that render sandboxed UI iframe cards (MCP Apps / SEP-1865):
  `vram-calc`, `cron-debugger`, `schema-viewer`, `api-uptime`, `jwt-decoder`,
  `hash-generator`, `color-studio`, `chrono-energy`, `gomoku`, `echarts`.
- **Four-surface generator**: a single `ToolMeta` definition in
  `shared/tools.ts` powers the gallery, the SEO landing page, the sandboxed
  embed, and the MCP server + discovery document.
- **MCP endpoint** at `https://mcp.gholl.com/mcp` (Streamable HTTP, no auth).
  Each tool returns `text` + `structuredContent` plus
  `_meta.ui.resourceUri = ui://gholl/<id>`; hosts fetch the card HTML via
  `resources/read` and get a self-contained single-file app.
- **Agent discovery document** at `/.well-known/mcp.json`.
- **SEO / GEO surfaces**: `llms.txt`, `sitemap.xml`, `robots.txt`.
- **Per-widget embeds** at `/embed/:id` — sandboxed, self-contained
  single-file apps for iframes and MCP Apps hosts.
- **Generated Open Graph images** at `/og/:name.png`.
- **Prerendered SEO pages** for `/` and every `/tools/:id`, so crawlers that
  don't run JS still see full content.
- **Bilingual README** (English / 中文).

[Unreleased]: https://github.com/Gholls/mcp-hub/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/Gholls/mcp-hub/releases/tag/v0.1.0
