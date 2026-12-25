---
name: codingcat-devrel
description: Log DevRel and Ambassador activities to the local CodingCat ledger, sync CodingCat.dev Blog Posts, Podcasts, Courses, and YouTube videos, refresh real analytics metrics (Cloudflare, YouTube, PostHog, GSC, cross-post rollups), export reports for GDE, AWS, GitHub Stars, Cloudflare, Microsoft MVP, and Sanity, open the DevRel Hub UI, and safely preview GDE-compliant Advocu drafts and metric patches.
---

# CodingCat DevRel Skill

Use this skill whenever the user wants to track, discover, measure, summarize, export, or submit Developer Relations and Ambassador activities through the `codingcat-devrel` MCP server (`devrel`) or CLI.

## Default Ledger and Architecture

- All tools read and write the shared local atomic ledger at `~/.codingcat-devrel/ledger.json` (overridable via `CODINGCAT_DEVREL_DATA_FILE`).
- Entries are deduplicated by canonical URL (lowercased host, stripped trailing slashes, removed `utm_*`, `ref`, and `fbclid` parameters, and normalized `youtu.be` links).
- Never print or expose secret values such as `ADVOCU_ACCESS_TOKEN`, `CLOUDFLARE_ANALYTICS_TOKEN`, `YOUTUBE_API_KEY`, `POSTHOG_PERSONAL_API_KEY`, `GSC_ACCESS_TOKEN`, `HASHNODE_PAT`, or `GITHUB_TOKEN`.

## MCP Tools Reference

| Tool | Purpose | Key Safety Rule |
| :--- | :--- | :--- |
| `open_devrel_hub` | Opens the interactive CodingCat DevRel Hub MCP App dashboard with Refresh Metrics button and GDE status badges | All parameters are optional; call with `{}` for the full overview |
| `log_activity` | Adds a DevRel activity to the local ledger with canonical URL dedupe | Use canonical CodingCat.dev terms and `YYYY-MM-DD` dates |
| `list_activities` | Filters activities by program, type, source, status, date range, quarter, or search query | Read-only; ideal before generating reports |
| `sync_sources` | Discovers content from Sanity, YouTube, DEV.to, Hashnode, and GitHub without hardcoded placeholder view counts | Always preview with `dryRun: true` first before writing to the ledger |
| `sync_metrics` | Refreshes real audience metrics from Cloudflare GraphQL, YouTube Statistics, PostHog HogQL, Google Search Console, and DEV.to/Hashnode cross-post rollups | Defaults to `dryRun: true`; supports `sources` and `days` (1 to 29, default 28) |
| `export_report` | Exports validated `markdown`, `csv`, or `json` reports for any program adapter | Read-only unless `outputPath` is explicitly provided |
| `submit_advocu` | Submits GDE drafts or threshold-gated `PATCH` metric updates (`patchMetrics`) to the Advocu Personal API with 14-day maturity, 50-reach floor, and cross-post deduplication | **Always run `dryRun: true` first.** Never pass `dryRun: false` without explicit user approval |
| `list_adapters` | Lists all registered Ambassador program adapters, modes, formats, and portal URLs | Read-only discovery tool |

## Real Analytics Sources Comparison

| Source | Provider / API | Captured Metrics | Retention / Accumulation | Credentials |
| :--- | :--- | :--- | :--- | :--- |
| `cloudflare` | Cloudflare Zone GraphQL (`httpRequestsAdaptiveGroups`) | `readers` (eyeball HTML HTTP 200 visits on `/post/%`, `/podcast/%`, `/course/%`) | 28-day window (max 29 days); non-shrinking accumulation | `CLOUDFLARE_ANALYTICS_TOKEN`, `CLOUDFLARE_API_TOKEN`, or Wrangler OAuth |
| `youtube` | YouTube Data API v3 (`videos.list?part=statistics`) | `views`, `likes`, `comments` (batched in chunks of 50) | Lifetime video counts | `YOUTUBE_API_KEY` |
| `posthog` | PostHog HogQL (`$pageview` unique `distinct_id` by `$pathname`) | `readers` (lifetime unique reader priority when configured) | Lifetime unique readers | `POSTHOG_PERSONAL_API_KEY`, `POSTHOG_PROJECT_ID` |
| `gsc` | Google Search Console (`searchAnalytics/query` by `page`) | `searchClicks`, `searchImpressions` | Rolling 90-day search window | `GSC_SITE_URL` + `GSC_ACCESS_TOKEN` or `GSC_SERVICE_ACCOUNT_PATH` |
| `crosspost` | DEV.to and Hashnode mirror rollup | `crossPostViews` rolled into canonical `codingcat.dev` parent; tags mirror with `isCrossPost: true` and `canonicalParentId` | Preserves mirror record while preventing double submissions | Ledger rollup (optional `HASHNODE_PAT`, `DEVTO_USERNAME`) |

## Built-in Ambassador Adapters

| Adapter ID | Program | Mode | Formats |
| :--- | :--- | :--- | :--- |
| `gde` | Google Developer Experts (Advocu) | Hybrid (Direct API + Export) | `markdown`, `csv`, `json` |
| `aws-cb` | AWS Community Builders | Structured Export | `markdown`, `csv`, `json` |
| `aws-heroes` | AWS Heroes | Structured Export | `markdown`, `csv`, `json` |
| `github-stars` | GitHub Stars | Structured Export | `markdown`, `csv`, `json` |
| `cloudflare` | Cloudflare Champions | Structured Export | `markdown`, `csv`, `json` |
| `microsoft-mvp` | Microsoft MVP | Structured Export | `markdown`, `csv`, `json` |
| `sanity-ambassador` | Sanity Ambassadors | Structured Export | `markdown`, `csv`, `json` |
| `generic` | Generic DevRel Rollup | Structured Export | `markdown`, `csv`, `json` |

## GDE Compliance Rules (Alfredo Morresi Guidelines)

Follow these five rules whenever preparing Google Developer Experts reports or Advocu drafts:

1. **14-day maturity wait (`minAgeDays = 14`)**: Wait 14 days after publication before submitting so real audience counts settle. Maturing items are skipped automatically unless explicitly overridden (`includeMaturing: true`).
2. **Real audience floor (`minReach = 50`)**: `content-creation` items require at least 50 real readers/views (`readers`, `views`, and rolled-up `crossPostViews`). Never use placeholder numbers.
3. **Cross-post deduplication (`skipCrossPosts = true`)**: DEV.to and Hashnode mirrors are linked to their canonical `codingcat.dev` parent (`canonicalParentId`), contribute `crossPostViews`, and are skipped from duplicate Advocu drafts.
4. **Quarterly cadence and substantive descriptions**: Keep descriptions at least 40 characters explaining what was built or taught, the Google technology connection, and the audience reached.
5. **Draft publishing and `patchMetrics` updates**:
   - Advocu Personal API creates **drafts only**. Always remind the user to publish approved drafts at `https://gde.advocu.com/home/activities/drafts`.
   - Set `patchMetrics: true` (always preview with `dryRun: true` first) to send `PATCH /activities/{id}` only for already-submitted Advocu records whose real reach grew by `>= 2x` AND `>= +500` over `lastAdvocuReportedReach`.

## Standard Workflows

### 1. Open the Interactive DevRel Hub

Call `open_devrel_hub` (optionally passing `program` or `quarter`, e.g. `2026-Q4`) to show the live CodingCat DevRel Hub with KPI reach metrics, program filters, cross-post/maturing badges, a Refresh Metrics trigger, a quick log form, and one-click exports.

### 2. Log a New Activity

Collect title, URL (if public), `YYYY-MM-DD` date, activity type (`content-creation`, `public-speaking`, `workshop`, `mentoring`, `product-feedback-given`, `interaction-with-googlers`, `stories`, `open-source`, or `community`), matching programs (e.g. `["gde", "cloudflare"]`), and real reach metrics (`readers`, `views`, `attendees`, `timeSpent`, `impact`, `stars`, or `prs`). Then call `log_activity`.

Use canonical CodingCat.dev terminology in titles and descriptions: **Courses**, **Lessons**, **Podcasts**, **Episodes**, **Blog**, **Blog Posts**, and **Diagrams**.

### 3. Sync Content Sources and Refresh Real Metrics

1. Run `sync_sources` with `dryRun: true` and the requested sources (`sanity`, `youtube`, `devto`, `hashnode`, `github`) plus optional `since` (`YYYY-MM-DD`).
2. Confirm with the user (or run with `dryRun: false` when explicitly asked to save).
3. Run `sync_metrics` (CLI: `codingcat-devrel metrics`) with `dryRun: true` first to preview real Cloudflare, YouTube, PostHog, Google Search Console, and cross-post rollup updates, then `dryRun: false` when confirmed to persist updated reach and `metricsHistory` snapshots.

### 4. Export Program Reports

1. Optionally call `list_activities` to verify date range and program counts.
2. Call `export_report` with `program` (for example `aws-cb`, `github-stars`, `cloudflare`, `microsoft-mvp`, `gde`), `format` (`markdown`, `csv`, or `json`), and optional `quarter` or `from`/`to` bounds.
3. Present the summary and exported content cleanly, or write to `outputPath` if requested.

### 5. Submit GDE Drafts or Metric Patches to Advocu (Mandatory Two-Step Gate)

1. Run `sync_metrics` first so all reach numbers reflect verified analytics rather than stale counts.
2. Call `submit_advocu` with `dryRun: true` (the default; optionally pass `patchMetrics: true` to preview `PATCH` updates for high-growth submitted items).
3. Show the user every eligible payload (title, `draftType`, date, tags, URL, and real reach metrics) plus the summary of skipped maturing (`< 14` days), low-reach (`< 50`), or cross-post items.
4. Ask for explicit confirmation before performing any live write.
5. Only after the user explicitly confirms live submission, call `submit_advocu` with `dryRun: false`, and remind the user to publish the resulting drafts in the Advocu UI at `https://gde.advocu.com/home/activities/drafts`.
