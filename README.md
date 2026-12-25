# CodingCat DevRel (`codingcat-devrel`)

Local-first Developer Relations and Ambassador activity ledger, CodingCat.dev content discovery engine, real analytics metrics synchronizer, multi-program exporter, standalone CLI, and cross-agent MCP server with an interactive MCP App UI.

Built by [Alex Patterson](https://codingcat.dev) for **CodingCat.dev** to track **Courses**, **Lessons**, **Podcasts**, **Episodes**, **Blog Posts**, **Diagrams**, conference talks, workshops, mentoring, and open-source contributions once, enrich them with real audience analytics, and report everywhere without cloud lock-in.

> Note: Legacy `https://devrel.codingcat.dev` permanently redirects (HTTP 301) to this repository (`https://github.com/CodingCatDev/codingcat-devrel`).

## Why Local-First?

Most DevRel trackers lock your speaking history and content metrics behind hosted OAuth gateways or program-specific portals. `codingcat-devrel` flips that model:

- **Single source of truth on your machine**: Atomic JSON ledger at `~/.codingcat-devrel/ledger.json` with canonical URL deduplication (lowercased hosts, stripped trailing slashes, removed `utm_*`/`ref`/`fbclid` query params, and normalized `youtu.be` links).
- **Discover once, measure real reach, export everywhere**: Pull published Blog Posts, Podcasts, and Courses from Sanity, videos from YouTube, articles from DEV.to and Hashnode, and public repositories from GitHub. Enrich them with real Cloudflare, YouTube, PostHog, Google Search Console, and cross-post rollup metrics via `sync_metrics`, then export formatted reports for 8 Ambassador programs.
- **GDE audit compliance by default**: Built-in gates follow Alfredo Morresi's Google Developer Experts reporting guidelines (14-day maturity wait, `>= 50` real audience floor, cross-post deduplication, quarterly cadence, and threshold-gated `PATCH` updates). Advocu Personal API submissions default to `dryRun: true` across both MCP tools and CLI commands so nothing ships live until you inspect the exact payload and confirm.
- **Works across every major AI coding agent**: Native Antigravity plugin (with interactive MCP App UI), plus standard stdio MCP configuration for Claude Code, Cursor, Codex, and Gemini CLI.

## Real Analytics Sources (`sync_metrics` / `codingcat-devrel metrics`)

Discovery (`sync_sources`) never fabricates placeholder view counts for Sanity or YouTube. Run `sync_metrics` (or `codingcat-devrel metrics`) to populate verified audience numbers and append timestamped `metricsHistory` snapshots.

| Source ID | Provider / API | Metrics Captured | Lookback & Accumulation | Auth / Configuration |
| :--- | :--- | :--- | :--- | :--- |
| `cloudflare` | Cloudflare Zone GraphQL (`httpRequestsAdaptiveGroups`) | `readers` (eyeball HTML HTTP 200 visits on `/post/%`, `/podcast/%`, `/course/%`) | 28-day rolling window (clamped to 29 days max); lifetime total uses non-shrinking accumulation | `CLOUDFLARE_ANALYTICS_TOKEN`, `CLOUDFLARE_API_TOKEN`, or Wrangler OAuth fallback + `CLOUDFLARE_ZONE_ID` / `CLOUDFLARE_DOMAIN` |
| `youtube` | YouTube Data API v3 (`videos.list?part=statistics`) | `views`, `likes`, `comments` (batched up to 50 video IDs per request) | Lifetime video statistics | `YOUTUBE_API_KEY` |
| `posthog` | PostHog HogQL (`$pageview` unique `distinct_id` by `$pathname`) | `readers` (takes priority for lifetime unique readers when configured) | Lifetime unique readers | `POSTHOG_PERSONAL_API_KEY`, `POSTHOG_PROJECT_ID`, optional `POSTHOG_HOST` |
| `gsc` | Google Search Console (`searchAnalytics/query` by `page`) | `searchClicks`, `searchImpressions` | Last 90 days | `GSC_SITE_URL` + `GSC_ACCESS_TOKEN` or `GSC_SERVICE_ACCOUNT_PATH` |
| `crosspost` | DEV.to and Hashnode canonical mirror rollup | `crossPostViews` rolled into canonical `codingcat.dev` parent; sets `isCrossPost: true` and `canonicalParentId` on mirror | Cumulative mirror views without deleting mirror records | Automatic across ledger records (optional `HASHNODE_PAT`, `DEVTO_USERNAME`, `HASHNODE_HOST` during discovery) |

Legacy placeholder counts (`250` on Sanity or `300` on YouTube with empty `metricsHistory`) are automatically replaced by real API figures on the first `sync_metrics` run so reach is never inflated.

## GDE Reporting Compliance (Alfredo Morresi Guidelines)

The `gde` adapter enforces five quality gates out of the box when validating and previewing Advocu submissions:

1. **14-day maturity wait (`minAgeDays = 14`)**: Newly published content is skipped as maturing for 14 days so real Cloudflare, YouTube, and cross-post reach numbers settle before reporting. Override only when explicitly needed via `includeMaturing: true` / `--include-maturing` or `minAgeDays` / `--min-age`.
2. **Real audience floor (`minReach = 50`)**: `content-creation` items must reach at least 50 real readers/views (`readers`, `views`, and rolled-up `crossPostViews`) before Advocu submission. Override with `minReach` / `--min-reach`.
3. **Cross-post deduplication (`skipCrossPosts = true`)**: DEV.to and Hashnode mirrors linked to a canonical `codingcat.dev` post (`isCrossPost: true` or `canonicalParentId` set) are rolled into the parent's `crossPostViews` and excluded from duplicate GDE draft submissions. Override with `skipCrossPosts: false` / `--include-cross-posts`.
4. **Quarterly cadence and substantive descriptions**: Target quarterly rollups with descriptions of at least 40 characters explaining what was built or taught, the Google technology connection, and the audience reached.
5. **Draft publishing and metric patching (`patchMetrics`)**:
   - The Advocu Personal API creates **drafts only**. After approving and submitting drafts, open [https://gde.advocu.com/home/activities/drafts](https://gde.advocu.com/home/activities/drafts) to review and publish them in the Advocu UI.
   - Use `patchMetrics: true` (or `--patch-metrics`) to preview or send `PATCH /activities/{id}` updates strictly for already-submitted activities (`externalIds.advocu` present) whose real reach grew by at least `2x` AND at least `+500` over `lastAdvocuReportedReach`. Always defaults to `dryRun: true`.

## Supported Ambassador Program Adapters

| Adapter ID | Program | Mode | Direct API Submit | Export Formats | Portal / Reference |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `gde` | Google Developer Experts | Hybrid | Yes (Advocu Personal API, 7 draft types + `PATCH`) | Markdown, CSV, JSON | [Advocu GDE Drafts](https://gde.advocu.com/home/activities/drafts) |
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

# Refresh real metrics from Cloudflare, YouTube, PostHog, GSC, and cross-post rollups
codingcat-devrel metrics --sources cloudflare,youtube,posthog,gsc,crosspost --days 28 --dry-run

# Save refreshed real metrics into the local ledger
codingcat-devrel metrics --sources cloudflare,youtube,crosspost --days 28

# Inspect ledger activities for Q4 2026
codingcat-devrel list --quarter 2026-Q4

# Print a quarterly impact report
codingcat-devrel report --quarter 2026-Q4

# Export an AWS Community Builders CSV report to disk
codingcat-devrel export --program aws-cb --format csv --quarter 2026-Q4 --out aws-cb-2026-q4.csv

# Preview Advocu GDE draft payloads with 14-day maturity and 50-reach gates (dry-run by default)
codingcat-devrel submit --program gde --min-age 14 --min-reach 50 --dry-run

# Preview PATCH metric updates for already-submitted GDE activities (>= 2x and >= +500 growth)
codingcat-devrel submit --program gde --patch-metrics --dry-run

# Submit live drafts to Advocu ONLY after verifying dry-run output (then publish at https://gde.advocu.com/home/activities/drafts)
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

All 8 MCP tool names stay concise (`<= 20` characters) so prefixed plugin identifiers (`codingcat-devrel_devrel_<tool>`) remain well within host tool-name limits.

| Tool | Description | Default Behavior |
| :--- | :--- | :--- |
| `open_devrel_hub` | Opens the CodingCat DevRel Hub interactive MCP App UI (`ui://codingcat-devrel/app.html`) with Refresh Metrics button and GDE badges | Optional `program` and `quarter` filters |
| `log_activity` | Logs an activity to `~/.codingcat-devrel/ledger.json` with canonical URL dedupe | Merges programs and tags on duplicate URLs |
| `list_activities` | Filters ledger items by program, type, source, status, date range, quarter, or query | Returns matching records and reach summary |
| `sync_sources` | Discovers Blog Posts, Podcasts, Courses, Videos, and repos across configured sources without fabricating placeholder views | `dryRun: true` by default |
| `sync_metrics` | Refreshes real audience metrics from Cloudflare GraphQL, YouTube Statistics, PostHog HogQL, Google Search Console, and cross-post rollups | `dryRun: true` by default; `days` 1 to 29 (default 28) |
| `export_report` | Generates validated `markdown`, `csv`, or `json` exports for any registered adapter | Optional `outputPath` to write directly to disk |
| `submit_advocu` | Submits GDE drafts or threshold-gated metric patches (`patchMetrics`) to the Advocu Personal API with 14-day maturity, 50-reach floor, and cross-post skip gates | `dryRun: true` by default; returns skipped reasons and drafts portal link; never exposes tokens |
| `list_adapters` | Lists registered DevRel program adapters, modes, formats, and portals | Read-only discovery |

## Environment Variables

Copy `.env.example` to `.env` (or `~/.codingcat-devrel/.env`) and populate only the integrations you use. Never commit `.env` files to git or print secret values.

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
HASHNODE_PAT=
GITHUB_USERNAME=
GITHUB_TOKEN=

# Optional real analytics sources for sync_metrics
CLOUDFLARE_ANALYTICS_TOKEN=
CLOUDFLARE_ZONE_ID=
CLOUDFLARE_DOMAIN=codingcat.dev
POSTHOG_PERSONAL_API_KEY=
POSTHOG_PROJECT_ID=
POSTHOG_HOST=https://us.posthog.com
GSC_SITE_URL=https://codingcat.dev/
GSC_ACCESS_TOKEN=
GSC_SERVICE_ACCOUNT_PATH=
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
