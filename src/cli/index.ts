import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  ActivityLedger,
  getActivityReach,
  getQuarter,
  loadEnvDefaults,
  resolveLedgerPath,
  syncSourcesToLedger,
} from "../core/index.js";
import {
  ActivityTypeSchema,
  ContentTypeSchema,
  EventFormatSchema,
  type ActivityInput,
  type ActivitySource,
  type ActivityStatus,
  type ActivityType,
  type ContentType,
  type EventFormat,
  type ExportFormat,
} from "../core/types.js";
import {
  getAdapter,
  inferPrograms,
  listAdapters,
  mapToAdvocuTags,
} from "../adapters/index.js";
import { SERVER_VERSION, startStdioMcpServer } from "../mcp/server.js";

export interface ParsedCliArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

const DEFAULT_IO: CliIo = {
  stdout: (text) => process.stdout.write(`${text}\n`),
  stderr: (text) => process.stderr.write(`${text}\n`),
};

const BOOLEAN_FLAGS = new Set([
  "help",
  "h",
  "version",
  "v",
  "json",
  "dry-run",
  "live",
  "private",
]);

export function parseCliArgs(argv: string[]): ParsedCliArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) continue;

    if (token === "-h") {
      flags.help = true;
      continue;
    }
    if (token === "-v") {
      flags.version = true;
      continue;
    }

    if (token.startsWith("--")) {
      const stripped = token.slice(2);
      const eqIndex = stripped.indexOf("=");
      if (eqIndex !== -1) {
        const key = stripped.slice(0, eqIndex);
        const value = stripped.slice(eqIndex + 1);
        flags[key] = value;
        continue;
      }

      if (BOOLEAN_FLAGS.has(stripped)) {
        flags[stripped] = true;
        continue;
      }

      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("-")) {
        flags[stripped] = next;
        i += 1;
      } else {
        flags[stripped] = true;
      }
      continue;
    }

    positionals.push(token);
  }

  const command = positionals[0] ?? "";
  return {
    command,
    positionals: positionals.slice(1),
    flags,
  };
}

function getStringFlag(flags: Record<string, string | boolean>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = flags[key];
    if (typeof val === "string" && val.length > 0) {
      return val;
    }
  }
  return undefined;
}

function getBoolFlag(flags: Record<string, string | boolean>, ...keys: string[]): boolean {
  for (const key of keys) {
    const val = flags[key];
    if (val === true) return true;
    if (typeof val === "string" && val.toLowerCase() === "true") return true;
  }
  return false;
}

function getIntFlag(flags: Record<string, string | boolean>, ...keys: string[]): number | undefined {
  const raw = getStringFlag(flags, ...keys);
  if (raw === undefined) return undefined;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed < 0) {
    throw new Error(`Invalid non-negative integer for --${keys[0]}: "${raw}"`);
  }
  return parsed;
}

function splitCsvFlag(value: string | undefined): string[] | undefined {
  if (!value) return undefined;
  const items = value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
}

export function formatCliHelp(): string {
  return [
    `codingcat-devrel v${SERVER_VERSION}`,
    "Local-first DevRel and Ambassador reporting CLI and MCP server by CodingCat.dev.",
    "",
    "Usage:",
    "  codingcat-devrel <command> [flags]",
    "",
    "Commands:",
    "  mcp       Start the stdio MCP server (includes CodingCat DevRel Hub MCP App)",
    "  log       Log a DevRel activity to the local atomic ledger",
    "  list      List and filter activities from the local ledger",
    "  sync      Discover activities from Sanity, YouTube, DEV.to, Hashnode, and GitHub",
    "  report    Print a Markdown or JSON impact summary",
    "  export    Export a program report (markdown, csv, or json)",
    "  submit    Validate or submit GDE activities to Advocu (dry-run by default)",
    "  adapters  List all registered DevRel and Ambassador program adapters",
    "",
    "Global Flags:",
    "  --data-file <path>   Override local ledger file path",
    "  --json               Output machine-readable JSON",
    "  -h, --help           Show this help message",
    "  -v, --version        Show CLI version",
    "",
    "Examples:",
    "  codingcat-devrel mcp",
    '  codingcat-devrel log --title "Cloudflare Workers MCP Guide" --url "https://codingcat.dev/post/cf-mcp" --date 2026-10-12 --program gde,cloudflare --readers 420',
    "  codingcat-devrel list --program gde --quarter 2026-Q4",
    "  codingcat-devrel sync --sources sanity,youtube --since 2026-01-01 --dry-run",
    "  codingcat-devrel report --quarter 2026-Q4",
    "  codingcat-devrel export --program aws-cb --format csv --out ./aws-cb-q4.csv",
    "  codingcat-devrel submit --program gde --dry-run",
  ].join("\n");
}

function sanitizeError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const token = process.env.ADVOCU_ACCESS_TOKEN;
  if (token && token.length > 4) {
    return raw.split(token).join("[REDACTED]");
  }
  return raw;
}

export async function runCli(argv: string[], io: CliIo = DEFAULT_IO): Promise<number> {
  loadEnvDefaults();
  const parsed = parseCliArgs(argv);
  const { command, flags } = parsed;

  if (getBoolFlag(flags, "version", "v")) {
    io.stdout(SERVER_VERSION);
    return 0;
  }

  if (getBoolFlag(flags, "help", "h") || !command) {
    io.stdout(formatCliHelp());
    return 0;
  }

  const dataFile = getStringFlag(flags, "data-file");
  const asJson = getBoolFlag(flags, "json");

  try {
    switch (command) {
      case "mcp": {
        await startStdioMcpServer({ dataFile });
        return 0;
      }

      case "adapters": {
        const adapters = listAdapters().map((a) => ({
          id: a.id,
          name: a.name,
          mode: a.mode,
          supportedFormats: a.supportedFormats,
          supportsDirectSubmit: a.supportsDirectSubmit,
          portalUrl: a.portalUrl ?? null,
          description: a.description,
        }));

        if (asJson) {
          io.stdout(JSON.stringify({ adapters }, null, 2));
          return 0;
        }

        const lines = [
          "| Adapter ID | Program | Mode | Formats | Portal |",
          "| --- | --- | --- | --- | --- |",
          ...adapters.map(
            (a) =>
              `| \`${a.id}\` | ${a.name} | ${a.mode} | ${a.supportedFormats.join(", ")} | ${a.portalUrl ?? "n/a"} |`
          ),
        ];
        io.stdout(lines.join("\n"));
        return 0;
      }

      case "log": {
        const title = getStringFlag(flags, "title");
        if (!title) {
          io.stderr("Error: --title is required for `log`.");
          return 1;
        }

        const url = getStringFlag(flags, "url");
        const activityDate =
          getStringFlag(flags, "date", "activity-date") ??
          new Date().toISOString().slice(0, 10);
        const description = getStringFlag(flags, "description") ?? "";
        const programsArg = splitCsvFlag(getStringFlag(flags, "program", "programs"));
        const tagsArg = splitCsvFlag(getStringFlag(flags, "tags"));

        const typeRaw = getStringFlag(flags, "type", "activity-type") ?? "content-creation";
        const activityType: ActivityType = ActivityTypeSchema.parse(typeRaw);

        const contentTypeRaw = getStringFlag(flags, "content-type");
        const contentType: ContentType | undefined = contentTypeRaw
          ? ContentTypeSchema.parse(contentTypeRaw)
          : undefined;

        const eventFormatRaw = getStringFlag(flags, "event-format");
        const eventFormat: EventFormat | undefined = eventFormatRaw
          ? EventFormatSchema.parse(eventFormatRaw)
          : undefined;

        const metrics: ActivityInput["metrics"] = {};
        const readers = getIntFlag(flags, "readers");
        const views = getIntFlag(flags, "views");
        const attendees = getIntFlag(flags, "attendees");
        const inPersonAttendees = getIntFlag(flags, "in-person-attendees");
        const timeSpent = getIntFlag(flags, "time-spent");
        const impact = getIntFlag(flags, "impact");
        const stars = getIntFlag(flags, "stars");
        const prs = getIntFlag(flags, "prs");

        if (readers !== undefined) metrics.readers = readers;
        if (views !== undefined) metrics.views = views;
        if (attendees !== undefined) metrics.attendees = attendees;
        if (inPersonAttendees !== undefined) metrics.inPersonAttendees = inPersonAttendees;
        if (timeSpent !== undefined) metrics.timeSpent = timeSpent;
        if (impact !== undefined) metrics.impact = impact;
        if (stars !== undefined) metrics.stars = stars;
        if (prs !== undefined) metrics.prs = prs;

        const haystack = [title, description, url ?? "", ...(tagsArg ?? [])].join(" ");
        const programs =
          programsArg && programsArg.length > 0 ? programsArg : inferPrograms(haystack);
        const tags = tagsArg && tagsArg.length > 0 ? tagsArg : mapToAdvocuTags(haystack);

        const ledger = new ActivityLedger(resolveLedgerPath(dataFile));
        const { record, duplicate } = ledger.add({
          title,
          url,
          activityDate,
          programs: programs.length > 0 ? programs : ["generic"],
          activityType,
          contentType,
          description,
          tags,
          metrics,
          eventFormat,
          country: getStringFlag(flags, "country"),
          city: getStringFlag(flags, "city"),
          cityState: getStringFlag(flags, "city-state"),
          private: getBoolFlag(flags, "private"),
          source: "manual",
          status: "logged",
        });

        if (asJson) {
          io.stdout(JSON.stringify({ record, duplicate }, null, 2));
        } else {
          const verb = duplicate ? "Updated (deduplicated)" : "Logged";
          io.stdout(
            `${verb}: [${record.id}] ${record.title} (${record.activityDate}) -> programs: ${record.programs.join(", ")}`
          );
        }
        return 0;
      }

      case "list": {
        const ledger = new ActivityLedger(resolveLedgerPath(dataFile));
        const filter = {
          program: getStringFlag(flags, "program"),
          activityType: getStringFlag(flags, "type", "activity-type") as ActivityType | undefined,
          source: getStringFlag(flags, "source") as ActivitySource | undefined,
          status: getStringFlag(flags, "status") as ActivityStatus | undefined,
          quarter: getStringFlag(flags, "quarter"),
          from: getStringFlag(flags, "from"),
          to: getStringFlag(flags, "to"),
          query: getStringFlag(flags, "query"),
          limit: getIntFlag(flags, "limit"),
        };

        const activities = ledger.list(filter);
        const summary = ledger.summarize({ ...filter, limit: undefined });

        if (asJson) {
          io.stdout(JSON.stringify({ count: activities.length, summary, activities }, null, 2));
          return 0;
        }

        if (activities.length === 0) {
          io.stdout("No activities found.");
          return 0;
        }

        const lines = [
          "| Date | Quarter | Title | Programs | Status | Reach |",
          "| --- | --- | --- | --- | --- | --- |",
          ...activities.map((a) => {
            const safeTitle = a.title.replace(/\|/g, "\\|");
            return `| ${a.activityDate} | ${getQuarter(a.activityDate)} | ${safeTitle} | ${a.programs.join(", ")} | ${a.status} | ${getActivityReach(a)} |`;
          }),
          "",
          `Total: ${summary.totalActivities} activities, ${summary.totalReach.toLocaleString("en-US")} reach.`,
        ];
        io.stdout(lines.join("\n"));
        return 0;
      }

      case "sync": {
        const sourcesRaw = splitCsvFlag(getStringFlag(flags, "sources"));
        const allowedSources = new Set(["sanity", "youtube", "devto", "hashnode", "github"]);
        const sources = sourcesRaw as
          | Array<"sanity" | "youtube" | "devto" | "hashnode" | "github">
          | undefined;

        if (sources) {
          for (const src of sources) {
            if (!allowedSources.has(src)) {
              io.stderr(`Error: Unknown sync source "${src}". Allowed: sanity, youtube, devto, hashnode, github.`);
              return 1;
            }
          }
        }

        const dryRun = getBoolFlag(flags, "dry-run");
        const syncOptions = {
          sources,
          since: getStringFlag(flags, "since"),
          dryRun,
          devtoUsername: getStringFlag(flags, "devto-username"),
          hashnodeHost: getStringFlag(flags, "hashnode-host"),
          githubUsername: getStringFlag(flags, "github-username"),
        };

        const ledger = new ActivityLedger(resolveLedgerPath(dataFile));
        const synced = await syncSourcesToLedger(ledger, syncOptions);

        if (asJson) {
          io.stdout(JSON.stringify(synced, null, 2));
          return 0;
        }

        if (dryRun) {
          io.stdout(
            `Dry-run sync: discovered ${synced.discovery.items.length} items (${synced.wouldAdd.length} new, ${synced.wouldDuplicate.length} existing) across ${synced.discovery.sourcesChecked.join(", ") || "none"}.`
          );
          for (const item of synced.discovery.items) {
            io.stdout(`  - [${item.activityDate}] ${item.title} (${item.source ?? "other"})`);
          }
          return 0;
        }

        io.stdout(
          `Sync complete: ${synced.added.length} added, ${synced.duplicates.length} deduplicated (${synced.discovery.items.length} discovered).`
        );
        return 0;
      }

      case "report": {
        const ledger = new ActivityLedger(resolveLedgerPath(dataFile));
        const filter = {
          program: getStringFlag(flags, "program"),
          quarter: getStringFlag(flags, "quarter"),
          from: getStringFlag(flags, "from"),
          to: getStringFlag(flags, "to"),
        };
        const summary = ledger.summarize(filter);

        if (asJson) {
          io.stdout(JSON.stringify({ filter, summary }, null, 2));
          return 0;
        }

        const programRows = Object.entries(summary.byProgram)
          .sort((a, b) => b[1] - a[1])
          .map(([prog, count]) => `| ${prog} | ${count} |`);
        const quarterRows = Object.entries(summary.byQuarter)
          .sort((a, b) => b[0].localeCompare(a[0]))
          .map(([q, info]) => `| ${q} | ${info.count} | ${info.reach.toLocaleString("en-US")} |`);

        const lines = [
          "# CodingCat.dev DevRel Impact Report",
          "",
          `- Total Activities: ${summary.totalActivities}`,
          `- Total Reach: ${summary.totalReach.toLocaleString("en-US")}`,
          `- Date Range: ${summary.dateRange.from ?? "n/a"} to ${summary.dateRange.to ?? "n/a"}`,
          "",
          "## By Program",
          "",
          "| Program | Activities |",
          "| --- | --- |",
          ...(programRows.length > 0 ? programRows : ["| none | 0 |"]),
          "",
          "## By Quarter",
          "",
          "| Quarter | Activities | Reach |",
          "| --- | --- | --- |",
          ...(quarterRows.length > 0 ? quarterRows : ["| none | 0 | 0 |"]),
        ];
        io.stdout(lines.join("\n"));
        return 0;
      }

      case "export": {
        const program = getStringFlag(flags, "program") ?? "generic";
        const formatRaw = getStringFlag(flags, "format") ?? "markdown";
        if (formatRaw !== "markdown" && formatRaw !== "csv" && formatRaw !== "json") {
          io.stderr(`Error: Unsupported export format "${formatRaw}". Use markdown, csv, or json.`);
          return 1;
        }
        const format: ExportFormat = formatRaw;
        const adapter = getAdapter(program);
        if (!adapter) {
          io.stderr(
            `Error: Unknown program adapter "${program}". Run "codingcat-devrel adapters" to list options.`
          );
          return 1;
        }

        const quarter = getStringFlag(flags, "quarter");
        const from = getStringFlag(flags, "from");
        const to = getStringFlag(flags, "to");
        const ledger = new ActivityLedger(resolveLedgerPath(dataFile));
        const activities = ledger.list({
          program: program === "generic" ? undefined : program,
          quarter,
          from,
          to,
        });

        const exported = adapter.formatExport(activities, format, { quarter, from, to });
        const outPath = getStringFlag(flags, "out", "output");

        if (outPath) {
          const resolvedOut = path.resolve(outPath);
          mkdirSync(path.dirname(resolvedOut), { recursive: true });
          writeFileSync(resolvedOut, exported.content, "utf8");
          if (asJson) {
            io.stdout(
              JSON.stringify(
                {
                  program: exported.program,
                  format: exported.format,
                  filename: exported.filename,
                  count: exported.count,
                  writtenPath: resolvedOut,
                },
                null,
                2
              )
            );
          } else {
            io.stdout(`Exported ${exported.count} activities to ${resolvedOut}`);
          }
          return 0;
        }

        io.stdout(exported.content);
        return 0;
      }

      case "submit": {
        const program = getStringFlag(flags, "program") ?? "gde";
        const adapter = getAdapter(program);
        if (!adapter || !adapter.submit) {
          io.stderr(`Error: Program "${program}" does not support direct API submission.`);
          return 1;
        }

        const explicitLive = getBoolFlag(flags, "live");
        const explicitDryRun = getBoolFlag(flags, "dry-run");
        // Safety default: always dry-run unless --live is explicitly set without --dry-run
        const dryRun = explicitDryRun || !explicitLive;

        const ledger = new ActivityLedger(resolveLedgerPath(dataFile));
        let candidates = ledger.list({
          program,
          quarter: getStringFlag(flags, "quarter"),
          from: getStringFlag(flags, "from"),
          to: getStringFlag(flags, "to"),
        });

        const idFilter = splitCsvFlag(getStringFlag(flags, "id", "ids"));
        if (idFilter && idFilter.length > 0) {
          const idSet = new Set(idFilter);
          candidates = candidates.filter((item) => idSet.has(item.id));
        } else {
          candidates = candidates.filter((item) => item.status !== "submitted");
        }

        const limit = getIntFlag(flags, "limit");
        if (limit !== undefined) {
          candidates = candidates.slice(0, limit);
        }

        const token = process.env.ADVOCU_ACCESS_TOKEN;
        if (!dryRun && (!token || token.startsWith("REPLACE_WITH_"))) {
          io.stderr(
            "Error: ADVOCU_ACCESS_TOKEN is not set. Pass --dry-run to preview payloads without submitting."
          );
          return 1;
        }

        const result = await adapter.submit(candidates, {
          dryRun,
          token: dryRun ? undefined : token,
          apiUrl: process.env.ADVOCU_API_URL,
        });

        if (!dryRun) {
          for (const item of result.results) {
            const existing = ledger.getById(item.activityId);
            if (!existing) continue;
            if (item.submitted) {
              ledger.update(item.activityId, {
                status: "submitted",
                externalIds: item.remoteId
                  ? { ...existing.externalIds, advocu: item.remoteId }
                  : existing.externalIds,
              });
            } else if (item.error) {
              ledger.update(item.activityId, { status: "advocu_error" });
            }
          }
        }

        if (asJson) {
          io.stdout(JSON.stringify(result, null, 2));
        } else {
          const modeLabel = dryRun ? "DRY-RUN" : "LIVE";
          io.stdout(
            `[${modeLabel}] ${result.program} submission: ${result.attempted} attempted, ${result.succeeded} succeeded, ${result.failed} failed.`
          );
          for (const item of result.results) {
            const status = item.error ? `ERROR (${item.error})` : item.dryRun ? "READY" : "SUBMITTED";
            io.stdout(`  - [${item.draftType}] ${item.title}: ${status}`);
          }
        }
        return result.failed > 0 ? 1 : 0;
      }

      default: {
        io.stderr(`Error: Unknown command "${command}". Run "codingcat-devrel --help" for usage.`);
        return 1;
      }
    }
  } catch (err) {
    io.stderr(`Error: ${sanitizeError(err)}`);
    return 1;
  }
}

function isDirectExecution(): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) return false;
  try {
    const entryReal = realpathSync(entryArg);
    const selfReal = realpathSync(fileURLToPath(import.meta.url));
    return pathToFileURL(entryReal).href === pathToFileURL(selfReal).href;
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  runCli(process.argv.slice(2)).then((code) => {
    if (code !== 0) {
      process.exit(code);
    }
  });
}
