---
name: codingcat-devrel
description: Log DevRel and Ambassador activities to the local CodingCat ledger, sync CodingCat.dev Blog Posts, Podcasts, Courses, and YouTube videos, export reports for GDE, AWS, GitHub Stars, Cloudflare, Microsoft MVP, and Sanity, open the DevRel Hub UI, and safely preview Advocu drafts.
---

# CodingCat DevRel Skill

Use this skill whenever the user wants to track, discover, summarize, export, or submit Developer Relations and Ambassador activities through the `codingcat-devrel` MCP server (`devrel`) or CLI.

## Default Ledger and Architecture

- All tools read and write the shared local atomic ledger at `~/.codingcat-devrel/ledger.json` (overridable via `CODINGCAT_DEVREL_DATA_FILE`).
- Entries are deduplicated by canonical URL (lowercased host, stripped trailing slashes, removed `utm_*`, `ref`, and `fbclid` parameters, and normalized `youtu.be` links).
- Never print or expose secret values such as `ADVOCU_ACCESS_TOKEN`, `YOUTUBE_API_KEY`, or `GITHUB_TOKEN`.

## MCP Tools Reference

| Tool | Purpose | Key Safety Rule |
| :--- | :--- | :--- |
| `open_devrel_hub` | Opens the interactive CodingCat DevRel Hub MCP App dashboard | All parameters are optional; call with `{}` for the full overview |
| `log_activity` | Adds a DevRel activity to the local ledger with canonical URL dedupe | Use canonical CodingCat.dev terms and `YYYY-MM-DD` dates |
| `list_activities` | Filters activities by program, type, source, status, date range, quarter, or search query | Read-only; ideal before generating reports |
| `sync_sources` | Discovers content from Sanity, YouTube, DEV.to, Hashnode, and GitHub | Always preview with `dryRun: true` first before writing to the ledger |
| `export_report` | Exports validated `markdown`, `csv`, or `json` reports for any program adapter | Read-only unless `outputPath` is explicitly provided |
| `submit_advocu` | Submits GDE activities to the Advocu Personal API | **Always run `dryRun: true` first.** Never pass `dryRun: false` without explicit user approval |
| `list_adapters` | Lists all registered Ambassador program adapters, modes, formats, and portal URLs | Read-only discovery tool |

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

## Standard Workflows

### 1. Open the Interactive DevRel Hub

Call `open_devrel_hub` (optionally passing `program` or `quarter`, e.g. `2026-Q4`) to show the live CodingCat DevRel Hub with KPI reach metrics, program filters, a quick log form, and one-click exports.

### 2. Log a New Activity

Collect title, URL (if public), `YYYY-MM-DD` date, activity type (`content-creation`, `public-speaking`, `workshop`, `mentoring`, `product-feedback-given`, `interaction-with-googlers`, `stories`, `open-source`, or `community`), matching programs (e.g. `["gde", "cloudflare"]`), and reach metrics (`readers`, `views`, `attendees`, `timeSpent`, `impact`, `stars`, or `prs`). Then call `log_activity`.

Use canonical CodingCat.dev terminology in titles and descriptions: **Courses**, **Lessons**, **Podcasts**, **Episodes**, **Blog**, **Blog Posts**, and **Diagrams**.

### 3. Sync CodingCat.dev Content Sources

1. Run `sync_sources` with `dryRun: true` and the requested sources (`sanity`, `youtube`, `devto`, `hashnode`, `github`) plus optional `since` (`YYYY-MM-DD`).
2. Review the discovered Blog Posts, Podcasts, Courses, and Videos with the user.
3. Only after confirmation (or when the user explicitly asks to save synced items), call `sync_sources` with `dryRun: false`.

### 4. Export Program Reports

1. Optionally call `list_activities` to verify date range and program counts.
2. Call `export_report` with `program` (for example `aws-cb`, `github-stars`, `cloudflare`, `microsoft-mvp`, `gde`), `format` (`markdown`, `csv`, or `json`), and optional `quarter` or `from`/`to` bounds.
3. Present the summary and exported content cleanly, or write to `outputPath` if requested.

### 5. Submit GDE Drafts to Advocu (Mandatory Two-Step Gate)

1. Call `submit_advocu` with `dryRun: true` (the default).
2. Show the user every draft payload (title, `draftType`, date, tags, URL, and reach metrics).
3. Ask for explicit confirmation before performing any live write.
4. Only after the user explicitly confirms live submission, call `submit_advocu` with `dryRun: false`.
