# CodingCat DevRel (`codingcat-devrel`)

Local-first Developer Relations and Ambassador activity ledger, CodingCat.dev content discovery engine, multi-program exporter, standalone CLI, and cross-agent MCP server with an interactive MCP App UI.

Built by [Alex Patterson](https://codingcat.dev) for **CodingCat.dev** to track **Courses**, **Lessons**, **Podcasts**, **Episodes**, **Blog Posts**, **Diagrams**, conference talks, workshops, mentoring, and open-source contributions once, then report everywhere without cloud lock-in.

## Why Local-First?

Most DevRel trackers lock your speaking history and content metrics behind hosted OAuth gateways or program-specific portals. `codingcat-devrel` flips that model:

- **Single source of truth on your machine**: Atomic JSON ledger at `~/.codingcat-devrel/ledger.json` with canonical URL deduplication (lowercased hosts, stripped trailing slashes, removed `utm_*`/`ref`/`fbclid` query params, and normalized `youtu.be` links).
- **Discover once, export everywhere**: Pull published Blog Posts, Podcasts, and Courses from Sanity, videos from YouTube, articles from DEV.to and Hashnode, and public repositories from GitHub, then export formatted reports for 8 Ambassador programs.
- **Safe by default**: Advocu Personal API submissions default to `dryRun: true` across both MCP tools and CLI commands so nothing ships live until you inspect the exact payload and confirm.
- **Works across every major AI coding agent**: Native Antigravity plugin (with interactive MCP App UI), plus standard stdio MCP configuration for Claude Code, Cursor, Codex, and Gemini CLI.

## Supported Ambassador Program Adapters

| Adapter ID | Program | Mode | Direct API Submit | Export Formats | Portal / Reference |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `gde` | Google Developer Experts | Hybrid | Yes (Advocu Personal API, 7 draft types) | Markdown, CSV, JSON | [Advocu GDE](https://gde.advocu.com) |
| `aws-cb` | AWS Community Builders | Structured Export | No | Markdown, CSV, JSON | AWS Community Builders Portal |
| `aws-heroes` | AWS Heroes | Structured Export | No | Markdown, CSV, JSON | AWS Heroes Quarterly Rollup |
| `github-stars` | GitHub Stars | Structured Export | No | Markdown, CSV, JSON | [GitHub Stars](https://stars.github.com) |
| `cloudflare` | Cloudflare Champions | Structured Export | No | Markdown, CSV, JSON | Cloudflare Developers Community |
| `microsoft-mvp` | Microsoft MVP | Structured Export | No | Markdown, CSV, JSON | [Microsoft MVP](https://mvp.microsoft.com) |
| `sanity-ambassador` | Sanity Ambassadors | Structured Export | No | Markdown, CSV, JSON | [Sanity Community](https://www.sanity.io/community) |
| `generic` | Generic DevRel Rollup | Structured Export | No | Markdown, CSV, JSON | Any internal or sponsor report |

## Cross-Agent Setup Comparison

| Agent / Client | Transport | Config Location | Interactive MCP App UI | Bundled Skill & Rules |
| :--- | :--- | :--- | :--- | :--- |
| **Antigravity** | Stdio Plugin | `~/.gemini/config/plugins/codingcat-devrel/` | Yes (`open_devrel_hub`) | Yes (`SKILL.md`, `AGENTS.md`) |
| **Claude Code** | Stdio MCP | `.mcp.json` or `claude mcp add` | Tool output | Optional skill copy |
| **Cursor** | Stdio MCP | `.cursor/mcp.json` | Tool output | Optional rules copy |
| **Codex** | Stdio MCP | `~/.codex/config.toml` | Tool output | Optional `AGENTS.md` |
| **Gemini CLI** | Stdio MCP | `~/.gemini/settings.json` | Tool output | Optional extension |
| **Standalone CLI** | Local binary | `npx codingcat-devrel` or global install | Terminal output | N/A |

## Quick Start

### Requirements

- Node.js 22 or newer (`node -v`)

### Install and Build from Source

```bash
git clone https://github.com/CodingCatDev/codingcat-devrel.git
cd codingcat-devrel
npm ci
npm run build
```

### Run Standalone CLI

```bash
# Start the stdio MCP server directly
npx codingcat-devrel mcp

# List all registered Ambassador adapters
codingcat-devrel adapters

# Log a CodingCat.dev Blog Post across multiple programs
codingcat-devrel log \
  --title "Architecting Hybrid Web AI with Chrome Built-in AI and Firebase" \
  --url "https://codingcat.dev/post/hybrid-web-ai-routing-gemini-nano-firebase-ai-logic-workers" \
  --date 2026-10-18 \
  --program gde,cloudflare \
  --type content-creation \
  --content-type Articles \
  --readers 450 \
  --tags "Firebase,Web - AI for Web Developers,Cloudflare"

# Preview content discovery across Sanity and YouTube (dry-run)
codingcat-devrel sync --sources sanity,youtube --since 2026-10-01 --dry-run

# Inspect ledger activities for Q4 2026
codingcat-devrel list --quarter 2026-Q4

# Print a quarterly impact report
codingcat-devrel report --quarter 2026-Q4

# Export an AWS Community Builders CSV report to disk
codingcat-devrel export --program aws-cb --format csv --quarter 2026-Q4 --out aws-cb-2026-q4.csv

# Preview Advocu GDE draft payloads (dry-run by default)
codingcat-devrel submit --program gde --dry-run

# Submit live to Advocu ONLY after verifying dry-run output
codingcat-devrel submit --program gde --live
```

## Copy-Paste Agent Configuration

### 1. Antigravity Plugin (Full MCP App UI + Skill + Rules)

Copy or link the built `dist/` folder alongside `plugin/` into `~/.gemini/config/plugins/codingcat-devrel/`:

```bash
mkdir -p ~/.gemini/config/plugins/codingcat-devrel
cp -r plugin/* ~/.gemini/config/plugins/codingcat-devrel/
cp -r dist ~/.gemini/config/plugins/codingcat-devrel/
```

If you manage Node 22 with `nvm`, point `command` in `~/.gemini/config/plugins/codingcat-devrel/mcp_config.json` to your Node 22 binary path (find it with `which node`):

```json
{
  "mcpServers": {
    "devrel": {
      "command": "/path/to/node22",
      "args": [
        "${PLUGIN_ROOT}/dist/cli.mjs",
        "mcp"
      ]
    }
  }
}
```

### 2. Claude Code

Using the CLI:

```bash
claude mcp add-json codingcat-devrel '{"type":"stdio","command":"npx","args":["-y","codingcat-devrel","mcp"]}'
```

Or add `.mcp.json` at your project root:

```json
{
  "mcpServers": {
    "codingcat-devrel": {
      "command": "npx",
      "args": ["-y", "codingcat-devrel", "mcp"]
    }
  }
}
```

### 3. Cursor

Add to `.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global):

```json
{
  "mcpServers": {
    "codingcat-devrel": {
      "command": "npx",
      "args": ["-y", "codingcat-devrel", "mcp"]
    }
  }
}
```

### 4. Codex

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.codingcat-devrel]
command = "npx"
args = ["-y", "codingcat-devrel", "mcp"]
```

### 5. Gemini CLI

Add to `~/.gemini/settings.json`:

```json
{
  "mcpServers": {
    "codingcat-devrel": {
      "command": "npx",
      "args": ["-y", "codingcat-devrel", "mcp"]
    }
  }
}
```

## MCP Tools Reference

All MCP tool names stay concise (`<= 20` characters) so prefixed plugin identifiers (`codingcat-devrel_devrel_<tool>`) remain well within host tool-name limits.

| Tool | Description | Default Behavior |
| :--- | :--- | :--- |
| `open_devrel_hub` | Opens the CodingCat DevRel Hub interactive MCP App UI (`ui://codingcat-devrel/app.html`) | Optional `program` and `quarter` filters |
| `log_activity` | Logs an activity to `~/.codingcat-devrel/ledger.json` with canonical URL dedupe | Merges programs and tags on duplicate URLs |
| `list_activities` | Filters ledger items by program, type, source, status, date range, quarter, or query | Returns matching records and reach summary |
| `sync_sources` | Discovers Blog Posts, Podcasts, Courses, Videos, and repos across configured sources | `dryRun: true` by default |
| `export_report` | Generates validated `markdown`, `csv`, or `json` exports for any registered adapter | Optional `outputPath` to write directly to disk |
| `submit_advocu` | Submits GDE drafts to the Advocu Personal API (all 7 Advocu draft types) | `dryRun: true` by default; never exposes tokens |
| `list_adapters` | Lists registered DevRel program adapters, modes, formats, and portals | Read-only discovery |

## Environment Variables

Copy `.env.example` to `.env` (or `~/.codingcat-devrel/.env`) and populate only the integrations you use. Never commit `.env` files to git.

```bash
# Override the default ~/.codingcat-devrel/ledger.json path
CODINGCAT_DEVREL_DATA_FILE=

# Google Developer Experts (Advocu Personal API)
ADVOCU_ACCESS_TOKEN=
ADVOCU_API_URL=https://api.advocu.com/personal-api/v1/gde

# Optional discovery sources
YOUTUBE_API_KEY=
CODINGCAT_CHANNEL_ID=UCnKZ8gEb78zXKMi1ns-IQ2g
SANITY_STUDIO_PROJECT_ID=hfh83o0w
SANITY_DATASET=production
DEVTO_USERNAME=
HASHNODE_HOST=
GITHUB_USERNAME=
GITHUB_TOKEN=
```

## Add a New Ambassador Adapter in One File

You can register any custom Ambassador, Champion, or internal DevRel reporting program in a single TypeScript file using `createProgramAdapter` and `registerAdapter`:

```ts
import { createProgramAdapter, registerAdapter } from "codingcat-devrel/adapters";
import { getActivityReach, getQuarter } from "codingcat-devrel/core";

export const astroAmbassadorAdapter = createProgramAdapter({
  id: "astro-ambassador",
  name: "Astro Ambassadors",
  description: "Tracks Astro Blog Posts, Courses, Podcasts, Diagrams, and community talks.",
  portalUrl: "https://astro.build/community",
  requireUrlForContent: true,
  topicPattern: /\b(astro|starlight|islands)\b/i,
  headers: ["Date", "Quarter", "Title", "Type", "URL", "Reach"],
  mapRow: (activity) => [
    activity.activityDate,
    getQuarter(activity.activityDate),
    activity.title,
    activity.contentType ?? activity.activityType,
    activity.url ?? "",
    getActivityReach(activity),
  ],
});

registerAdapter(astroAmbassadorAdapter);
```

Once registered, `astro-ambassador` works immediately across `export_report`, `list_adapters`, and `codingcat-devrel export --program astro-ambassador`.

## Development and Verification

```bash
npm run typecheck
npm run build
npm test
npm run lint:style
```

## License

MIT. Built with care by [CodingCat.dev](https://codingcat.dev).
