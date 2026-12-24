import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  ActivityLedger,
  getActivityReach,
  getQuarter,
  loadEnvDefaults,
  resolveLedgerPath,
  syncSourcesToLedger,
} from "../core/index.js";
import {
  ActivityMetricsSchema,
  ActivitySourceSchema,
  ActivityStatusSchema,
  ActivityTypeSchema,
  ContentTypeSchema,
  EventFormatSchema,
  type ActivityInput,
  type ActivityRecord,
  type DevRelAdapter,
  type ExportFormat,
} from "../core/types.js";
import {
  getAdapter,
  inferPrograms,
  listAdapters,
  mapToAdvocuTags,
} from "../adapters/index.js";

export const APP_RESOURCE_URI = "ui://codingcat-devrel/app.html";
export const APP_RESOURCE_MIME_TYPE = "text/html;profile=mcp-app";
export const SERVER_NAME = "codingcat-devrel";
export const SERVER_VERSION = "0.1.0";

export const REGISTERED_TOOL_NAMES = [
  "open_devrel_hub",
  "log_activity",
  "list_activities",
  "sync_sources",
  "export_report",
  "submit_advocu",
  "list_adapters",
] as const;

export interface DevRelServerOptions {
  dataFile?: string;
}

const FALLBACK_APP_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CodingCat.dev DevRel Hub</title>
  <style>
    body {
      margin: 0;
      padding: 24px;
      font-family: var(--font-sans, system-ui, -apple-system, sans-serif);
      background: var(--color-background-primary, #1D1528);
      color: var(--color-text-primary, #FAF9FC);
    }
    .card {
      max-width: 680px;
      margin: 0 auto;
      padding: 20px;
      border-radius: 12px;
      background: var(--color-background-secondary, #2A1155);
      border: 1px solid var(--color-border-primary, #7C3AED);
    }
    h1 { margin: 0 0 8px; font-size: 20px; }
    p { margin: 0; line-height: 1.5; color: var(--color-text-secondary, #D8CCF0); }
    .badge {
      display: inline-block;
      margin-top: 12px;
      padding: 4px 10px;
      border-radius: 999px;
      background: #86EFAC;
      color: #1D1528;
      font-size: 12px;
      font-weight: 700;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>CodingCat.dev DevRel Hub</h1>
    <p>Build the self-contained MCP App bundle with <code>npm run build</code> to load the full interactive dashboard for Courses, Podcasts, Blog Posts, Diagrams, Talks, and Open Source.</p>
    <span class="badge">Fallback View Active</span>
  </div>
</body>
</html>`;

export function resolveAppHtml(): string {
  const envPath = process.env.CODINGCAT_DEVREL_APP_HTML;
  if (envPath && existsSync(envPath)) {
    return readFileSync(envPath, "utf8");
  }

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "app.html"),
    path.resolve(currentDir, "..", "app.html"),
    path.resolve(currentDir, "..", "..", "dist", "app.html"),
    path.resolve(process.cwd(), "dist", "app.html"),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return readFileSync(candidate, "utf8");
    }
  }

  return FALLBACK_APP_HTML;
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function serializeAdapter(adapter: DevRelAdapter) {
  return {
    id: adapter.id,
    name: adapter.name,
    mode: adapter.mode,
    description: adapter.description,
    portalUrl: adapter.portalUrl ?? null,
    supportedFormats: adapter.supportedFormats,
    supportsDirectSubmit: adapter.supportsDirectSubmit,
  };
}

function formatSummaryLine(
  totalActivities: number,
  totalReach: number,
  byProgram: Record<string, number>
): string {
  const programBreakdown = Object.entries(byProgram)
    .sort((a, b) => b[1] - a[1])
    .map(([program, count]) => `${program}: ${count}`)
    .join(", ");
  const suffix = programBreakdown ? ` (${programBreakdown})` : "";
  return `${totalActivities} activities logged, ${totalReach.toLocaleString("en-US")} total reach${suffix}.`;
}

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const token = process.env.ADVOCU_ACCESS_TOKEN;
  if (token && token.length > 4) {
    return raw.split(token).join("[REDACTED]");
  }
  return raw;
}

function filterForProgram(
  ledger: ActivityLedger,
  program: string,
  options: { quarter?: string; from?: string; to?: string }
): ActivityRecord[] {
  return ledger.list({
    program: program === "generic" ? undefined : program,
    quarter: options.quarter,
    from: options.from,
    to: options.to,
  });
}

export function createDevRelMcpServer(options: DevRelServerOptions = {}): McpServer {
  loadEnvDefaults();
  const ledgerPath = resolveLedgerPath(options.dataFile);
  const ledger = new ActivityLedger(ledgerPath);

  const server = new McpServer(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
    }
  );

  // Register interactive MCP App UI resource
  server.registerResource(
    "codingcat-devrel-hub",
    APP_RESOURCE_URI,
    {
      title: "CodingCat DevRel Hub",
      description:
        "Interactive CodingCat.dev DevRel and Ambassador reporting hub for Courses, Podcasts, Blog Posts, Diagrams, Talks, and Open Source.",
      mimeType: APP_RESOURCE_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: APP_RESOURCE_URI,
          mimeType: APP_RESOURCE_MIME_TYPE,
          text: resolveAppHtml(),
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    })
  );

  // 1. open_devrel_hub: Opens interactive MCP App (aux_pane + global entrypoints)
  server.registerTool(
    "open_devrel_hub",
    {
      title: "CodingCat DevRel",
      description:
        "Open the interactive CodingCat.dev DevRel and Ambassador reporting hub. All arguments are optional; pass {} to load the full dashboard.",
      inputSchema: {
        program: z
          .string()
          .optional()
          .describe("Optional program filter (gde, aws-cb, aws-heroes, github-stars, cloudflare, microsoft-mvp, sanity-ambassador)."),
        quarter: z
          .string()
          .optional()
          .describe("Optional quarter filter in YYYY-QN format (for example, 2026-Q4)."),
        query: z
          .string()
          .optional()
          .describe("Optional keyword search across activity titles, descriptions, and tags."),
        limit: z
          .number()
          .int()
          .positive()
          .max(500)
          .optional()
          .describe("Optional maximum number of activities to include (default 200)."),
      },
      _meta: {
        ui: {
          resourceUri: APP_RESOURCE_URI,
        },
        "com.google.antigravity/ui": {
          entrypoints: [
            { type: "aux_pane", title: "CodingCat DevRel" },
            { type: "global", title: "CodingCat DevRel" },
          ],
        },
      },
    },
    async (args) => {
      const filter = {
        program: args.program,
        quarter: args.quarter,
        query: args.query,
        limit: args.limit ?? 200,
      };
      const activities = ledger.list(filter);
      const summary = ledger.summarize({
        program: args.program,
        quarter: args.quarter,
        query: args.query,
      });
      const adapters = listAdapters().map(serializeAdapter);

      const enriched = activities.map((activity) => ({
        ...activity,
        quarter: getQuarter(activity.activityDate),
        reach: getActivityReach(activity),
      }));

      const summaryLine = formatSummaryLine(
        summary.totalActivities,
        summary.totalReach,
        summary.byProgram
      );

      return {
        content: [
          {
            type: "text" as const,
            text: `CodingCat.dev DevRel Hub ready. ${summaryLine}`,
          },
        ],
        structuredContent: {
          activities: enriched,
          summary,
          adapters,
          filters: {
            program: args.program ?? "",
            quarter: args.quarter ?? "",
            query: args.query ?? "",
          },
          ledgerPath,
        },
      };
    }
  );

  // 2. log_activity: Logs an activity with URL deduplication
  server.registerTool(
    "log_activity",
    {
      title: "Log DevRel Activity",
      description:
        "Log a DevRel or Ambassador activity (Blog Posts, Podcasts, Episodes, Courses, Lessons, Diagrams, Talks, or Open Source) to the local atomic ledger with URL deduplication.",
      inputSchema: {
        title: z.string().min(3).max(200).describe("Activity title."),
        url: z.string().url().max(500).optional().describe("Canonical public URL for the activity."),
        activityDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD")
          .optional()
          .describe("Activity date in YYYY-MM-DD format (defaults to today)."),
        programs: z
          .array(z.string().min(1))
          .optional()
          .describe("Target program IDs (gde, aws-cb, aws-heroes, github-stars, cloudflare, microsoft-mvp, sanity-ambassador, generic)."),
        activityType: ActivityTypeSchema.optional().describe("Activity category (defaults to content-creation)."),
        contentType: ContentTypeSchema.optional().describe("Content format (Articles, Videos, Podcasts, Courses, Talks, Demos, Code contribution, Newsletters, Books, Other)."),
        description: z.string().max(2000).optional().describe("Short description or summary."),
        tags: z.array(z.string()).optional().describe("Technology or Advocu tags."),
        metrics: ActivityMetricsSchema.optional().describe("Numeric metrics such as readers, views, attendees, timeSpent, impact, stars, or prs."),
        source: ActivitySourceSchema.optional().describe("Source system (defaults to manual)."),
        status: ActivityStatusSchema.optional().describe("Workflow status (defaults to logged)."),
        eventFormat: EventFormatSchema.optional().describe("Event format for speaking or workshops (In-Person, Virtual, Hybrid)."),
        country: z.string().max(100).optional(),
        city: z.string().max(100).optional(),
        cityState: z.string().max(100).optional(),
        additionalInfo: z.string().max(2000).optional(),
        productDescription: z.string().max(500).optional(),
        whyIsSignificant: z.string().max(2000).optional(),
        significanceType: z.string().max(200).optional(),
        private: z.boolean().optional(),
      },
    },
    async (args) => {
      const haystack = [args.title, args.description ?? "", args.url ?? "", ...(args.tags ?? [])].join(" ");
      const inferredPrograms = args.programs && args.programs.length > 0
        ? args.programs
        : inferPrograms(haystack);
      const inferredTags = args.tags && args.tags.length > 0
        ? args.tags
        : mapToAdvocuTags(haystack);

      const input: ActivityInput = {
        title: args.title,
        url: args.url,
        activityDate: args.activityDate ?? todayIsoDate(),
        programs: inferredPrograms.length > 0 ? inferredPrograms : ["generic"],
        activityType: args.activityType ?? "content-creation",
        contentType: args.contentType,
        description: args.description ?? "",
        tags: inferredTags,
        metrics: args.metrics ?? {},
        source: args.source ?? "manual",
        status: args.status ?? "logged",
        eventFormat: args.eventFormat,
        country: args.country,
        city: args.city,
        cityState: args.cityState,
        additionalInfo: args.additionalInfo,
        productDescription: args.productDescription,
        whyIsSignificant: args.whyIsSignificant,
        significanceType: args.significanceType,
        private: args.private ?? false,
      };

      const { record, duplicate } = ledger.add(input);
      const actionLabel = duplicate ? "Updated existing activity (URL deduplicated)" : "Logged new activity";

      return {
        content: [
          {
            type: "text" as const,
            text: `${actionLabel}: "${record.title}" (${record.id}) for programs [${record.programs.join(", ")}] on ${record.activityDate}.`,
          },
        ],
        structuredContent: {
          record,
          duplicate,
        },
      };
    }
  );

  // 3. list_activities: Lists and filters activities with summary stats
  server.registerTool(
    "list_activities",
    {
      title: "List DevRel Activities",
      description:
        "List and filter logged DevRel activities by program, activityType, source, status, date range, quarter, or keyword query, returning summary statistics.",
      inputSchema: {
        program: z.string().optional(),
        activityType: ActivityTypeSchema.optional(),
        source: ActivitySourceSchema.optional(),
        status: ActivityStatusSchema.optional(),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD").optional(),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD").optional(),
        quarter: z.string().optional(),
        query: z.string().optional(),
        limit: z.number().int().positive().max(500).optional(),
      },
    },
    async (args) => {
      const activities = ledger.list(args);
      const summary = ledger.summarize({
        program: args.program,
        activityType: args.activityType,
        source: args.source,
        status: args.status,
        from: args.from,
        to: args.to,
        quarter: args.quarter,
        query: args.query,
      });

      const enriched = activities.map((activity) => ({
        ...activity,
        quarter: getQuarter(activity.activityDate),
        reach: getActivityReach(activity),
      }));

      const summaryLine = formatSummaryLine(
        summary.totalActivities,
        summary.totalReach,
        summary.byProgram
      );

      return {
        content: [
          {
            type: "text" as const,
            text: `Returned ${enriched.length} of ${summary.totalActivities} matching activities. ${summaryLine}`,
          },
        ],
        structuredContent: {
          activities: enriched,
          summary,
          count: enriched.length,
        },
      };
    }
  );

  // 4. sync_sources: Discovers activities from external sources (dryRun defaults to true)
  server.registerTool(
    "sync_sources",
    {
      title: "Sync Activity Sources",
      description:
        "Discover DevRel activities from Sanity, YouTube, DEV.to, Hashnode, and GitHub. Defaults to dryRun=true for a safe preview; pass dryRun=false to write deduplicated items to the ledger.",
      inputSchema: {
        sources: z
          .array(z.enum(["sanity", "youtube", "devto", "hashnode", "github"]))
          .optional()
          .describe("Sources to query (defaults to all configured sources)."),
        since: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD")
          .optional()
          .describe("Only include activities published on or after YYYY-MM-DD."),
        dryRun: z
          .boolean()
          .optional()
          .describe("When true (default), previews discovered activities without writing to the ledger."),
        devtoUsername: z.string().optional(),
        hashnodeHost: z.string().optional(),
        githubUsername: z.string().optional(),
      },
    },
    async (args) => {
      const dryRun = args.dryRun ?? true;
      const syncOptions = {
        sources: args.sources,
        since: args.since,
        dryRun,
        devtoUsername: args.devtoUsername,
        hashnodeHost: args.hashnodeHost,
        githubUsername: args.githubUsername,
      };

      try {
        const synced = await syncSourcesToLedger(ledger, syncOptions);
        if (dryRun) {
          return {
            content: [
              {
                type: "text" as const,
                text: `Dry-run discovery complete: found ${synced.discovery.items.length} candidate activities (${synced.wouldAdd.length} new, ${synced.wouldDuplicate.length} existing) across ${synced.discovery.sourcesChecked.join(", ") || "configured sources"}. Pass dryRun=false to save to the ledger.`,
              },
            ],
            structuredContent: {
              dryRun: true,
              discoveredCount: synced.discovery.items.length,
              wouldAddCount: synced.wouldAdd.length,
              wouldDuplicateCount: synced.wouldDuplicate.length,
              discovered: synced.discovery.items,
              sourcesChecked: synced.discovery.sourcesChecked,
              sourcesSkipped: synced.discovery.sourcesSkipped,
              errors: synced.discovery.errors,
            },
          };
        }

        return {
          content: [
            {
              type: "text" as const,
              text: `Sync complete: ${synced.added.length} added, ${synced.duplicates.length} deduplicated, ${synced.discovery.items.length} total discovered.`,
            },
          ],
          structuredContent: {
            dryRun: false,
            addedCount: synced.added.length,
            duplicatesCount: synced.duplicates.length,
            discoveredCount: synced.discovery.items.length,
            added: synced.added,
            duplicates: synced.duplicates,
            sourcesChecked: synced.discovery.sourcesChecked,
            sourcesSkipped: synced.discovery.sourcesSkipped,
            errors: synced.discovery.errors,
          },
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Source sync failed: ${sanitizeErrorMessage(err)}`,
            },
          ],
        };
      }
    }
  );

  // 5. export_report: Generates CSV, JSON, or Markdown export for any registered adapter
  server.registerTool(
    "export_report",
    {
      title: "Export DevRel Report",
      description:
        "Generate a validated csv, json, or markdown export for any registered DevRel or Ambassador program adapter, with optional quarter/date filters and optional outputPath.",
      inputSchema: {
        program: z
          .string()
          .optional()
          .describe("Registered adapter ID (gde, aws-cb, aws-heroes, github-stars, cloudflare, microsoft-mvp, sanity-ambassador, generic). Defaults to generic."),
        format: z
          .enum(["markdown", "csv", "json"])
          .optional()
          .describe("Output format: markdown, csv, or json (defaults to markdown)."),
        quarter: z.string().optional().describe("Optional quarter filter (for example, 2026-Q4)."),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD").optional(),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD").optional(),
        outputPath: z
          .string()
          .optional()
          .describe("Optional filesystem path where the exported report should be written."),
      },
    },
    async (args) => {
      const program = args.program ?? "generic";
      const format: ExportFormat = args.format ?? "markdown";
      const adapter = getAdapter(program);

      if (!adapter) {
        const available = listAdapters()
          .map((item) => item.id)
          .join(", ");
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Unknown program adapter "${program}". Available adapters: ${available}.`,
            },
          ],
        };
      }

      if (!adapter.supportedFormats.includes(format)) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Adapter "${adapter.id}" does not support "${format}". Supported formats: ${adapter.supportedFormats.join(", ")}.`,
            },
          ],
        };
      }

      const activities = filterForProgram(ledger, program, {
        quarter: args.quarter,
        from: args.from,
        to: args.to,
      });

      const exportResult = adapter.formatExport(activities, format, {
        quarter: args.quarter,
        from: args.from,
        to: args.to,
      });

      let writtenPath: string | null = null;
      if (args.outputPath) {
        const resolvedOut = path.resolve(args.outputPath);
        mkdirSync(path.dirname(resolvedOut), { recursive: true });
        writeFileSync(resolvedOut, exportResult.content, "utf8");
        writtenPath = resolvedOut;
      }

      const fileNote = writtenPath ? ` Saved to ${writtenPath}.` : "";
      return {
        content: [
          {
            type: "text" as const,
            text: `Exported ${exportResult.count} activities for ${adapter.name} (${format}, filename: ${exportResult.filename}).${fileNote}`,
          },
        ],
        structuredContent: {
          ...exportResult,
          writtenPath,
        },
      };
    }
  );

  // 6. submit_advocu: Submits matching GDE activities to Advocu (dryRun defaults to true!)
  server.registerTool(
    "submit_advocu",
    {
      title: "Submit Advocu GDE Drafts",
      description:
        "Validate and submit matching GDE activities to the Advocu Personal API. Defaults to dryRun=true so no live network requests are made unless dryRun=false is explicitly passed.",
      inputSchema: {
        dryRun: z
          .boolean()
          .optional()
          .describe("Safety default is true. Set to false only when ready to submit live drafts to Advocu."),
        ids: z
          .array(z.string().min(1))
          .optional()
          .describe("Optional specific ledger activity IDs to submit."),
        quarter: z.string().optional(),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD").optional(),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD").optional(),
        limit: z.number().int().positive().max(100).optional(),
      },
    },
    async (args) => {
      const dryRun = args.dryRun ?? true;
      const gdeAdapter = getAdapter("gde");
      if (!gdeAdapter || !gdeAdapter.submit) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: "The GDE (Advocu) adapter is not registered or does not support direct submission.",
            },
          ],
        };
      }

      let candidates = ledger.list({
        program: "gde",
        quarter: args.quarter,
        from: args.from,
        to: args.to,
      });

      if (args.ids && args.ids.length > 0) {
        const idSet = new Set(args.ids);
        candidates = candidates.filter((item) => idSet.has(item.id));
      } else {
        candidates = candidates.filter((item) => item.status !== "submitted");
      }

      if (args.limit !== undefined) {
        candidates = candidates.slice(0, args.limit);
      }

      const token = process.env.ADVOCU_ACCESS_TOKEN;
      if (!dryRun && (!token || token.startsWith("REPLACE_WITH_"))) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: "Cannot run live Advocu submission: ADVOCU_ACCESS_TOKEN is not configured. Re-run with dryRun=true to preview payloads safely.",
            },
          ],
        };
      }

      try {
        const result = await gdeAdapter.submit(candidates, {
          dryRun,
          token: dryRun ? undefined : token,
          apiUrl: process.env.ADVOCU_API_URL,
        });

        if (!dryRun) {
          for (const item of result.results) {
            const existing = ledger.getById(item.activityId);
            if (!existing) continue;
            if (item.submitted) {
              const nextExternalIds = item.remoteId
                ? { ...existing.externalIds, advocu: item.remoteId }
                : existing.externalIds;
              ledger.update(item.activityId, {
                status: "submitted",
                externalIds: nextExternalIds,
              });
            } else if (item.error) {
              ledger.update(item.activityId, {
                status: "advocu_error",
              });
            }
          }
        }

        const modeText = dryRun ? "Dry-run preview" : "Live submission";
        return {
          content: [
            {
              type: "text" as const,
              text: `${modeText} for Advocu GDE complete: ${result.attempted} attempted, ${result.succeeded} succeeded, ${result.failed} failed.`,
            },
          ],
          structuredContent: {
            ...result,
          },
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Advocu submission failed: ${sanitizeErrorMessage(err)}`,
            },
          ],
        };
      }
    }
  );

  // 7. list_adapters: Lists all registered DevRel/Ambassador adapters
  server.registerTool(
    "list_adapters",
    {
      title: "List Program Adapters",
      description:
        "List all registered DevRel and Ambassador program adapters, their reporting modes, supported export formats, and portal URLs.",
      inputSchema: {},
    },
    async () => {
      const adapters = listAdapters().map(serializeAdapter);
      const summary = adapters
        .map((adapter) => `${adapter.id} (${adapter.mode}: ${adapter.supportedFormats.join("/")})`)
        .join(", ");

      return {
        content: [
          {
            type: "text" as const,
            text: `${adapters.length} registered DevRel adapters: ${summary}.`,
          },
        ],
        structuredContent: {
          adapters,
        },
      };
    }
  );

  return server;
}

export async function startStdioMcpServer(
  options: DevRelServerOptions = {}
): Promise<McpServer> {
  const server = createDevRelMcpServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  return server;
}
