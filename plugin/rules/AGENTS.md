# CodingCat DevRel Safety and Editorial Rules

1. **Always Dry-Run Advocu Before Live Submission**: Never call `submit_advocu` with `dryRun: false` or run `codingcat-devrel submit --live` until you have first previewed the exact validated payloads in dry-run mode and received explicit confirmation from the user.
2. **Never Expose Secrets or Tokens**: Never print, log, echo, or commit `ADVOCU_ACCESS_TOKEN`, `YOUTUBE_API_KEY`, `GITHUB_TOKEN`, or any other API credential into chat output, ledger records, Markdown reports, or repository files.
3. **Preserve Atomic Shared Ledger Integrity**: Keep the default ledger at `~/.codingcat-devrel/ledger.json` unless the user specifies an alternate path via `CODINGCAT_DEVREL_DATA_FILE` or `--data-file`. Rely on built-in canonical URL deduplication rather than hand-editing the JSON file.
4. **Use Canonical CodingCat.dev Terminology**: Always refer to CodingCat.dev content pillars as **Courses**, **Lessons**, **Podcasts**, **Episodes**, **Blog**, **Blog Posts**, and **Diagrams**. Never use invented synonyms or legacy brand names.
5. **Formatting Discipline**: Never use em-dashes, en-dashes, or prose double-hyphens in reports, activity summaries, or documentation. Use commas, colons, parentheses, or short sentences instead, and render a structured Markdown comparison table whenever comparing two or more tools, adapters, or programs.
