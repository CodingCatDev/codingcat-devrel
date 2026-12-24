import { getActivityReach, getQuarter, summarizeActivities } from "../core/ledger.js";
import type {
  ActivityRecord,
  AdapterExportResult,
  ExportFormat,
  ReportSummary,
} from "../core/types.js";

export { summarizeActivities };

const PROGRAM_MATCH_RULES: Array<[RegExp, string]> = [
  [
    /\b(firebase|web[- ]?ai|chrome[- ]?built[- ]?in[- ]?ai|gemini|gemma|webmcp|webgpu|angular|android|flutter|google[- ]?cloud|cloud[- ]?run|genkit|gde|mediapipe|vertex[- ]?ai|google[- ]?ai|ai[- ]?studio|adk|agent development kit|devtools|bigquery|workspace)\b/i,
    "gde",
  ],
  [
    /\b(aws|amazon web services|lambda|dynamodb|amplify|bedrock|sagemaker|cloudfront|cloudformation|aws cdk|step functions|appsync|ecs|eks|s3|ec2)\b/i,
    "aws-cb",
  ],
  [/\b(aws hero|aws heroes)\b/i, "aws-heroes"],
  [
    /\b(cloudflare|workers|wrangler|\bd1\b|\br2\b|durable objects|cloudflare pages|workers ai|hyperdrive|miniflare)\b/i,
    "cloudflare",
  ],
  [
    /\b(github|github actions|github copilot|copilot|open[- ]?source|octokit|codespaces|github stars)\b/i,
    "github-stars",
  ],
  [
    /\b(microsoft|azure|playwright|vs ?code|visual studio|dotnet|\.net|blazor|cosmos db|semantic kernel|microsoft mvp)\b/i,
    "microsoft-mvp",
  ],
  [
    /\b(sanity|groq|portable text|sanity studio|content lake)\b/i,
    "sanity-ambassador",
  ],
];

export function inferPrograms(haystack: string, extraTags: string[] = []): string[] {
  const combined = `${haystack} ${extraTags.join(" ")}`.trim();
  const matched: string[] = [];

  for (const [pattern, programId] of PROGRAM_MATCH_RULES) {
    if (pattern.test(combined) && !matched.includes(programId)) {
      matched.push(programId);
    }
  }

  return matched.length > 0 ? matched : ["generic"];
}

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  const text = String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, "\"\"")}"`;
  }
  return text;
}

export function formatCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map((cell) => escapeCsvCell(cell)).join(",")];
  for (const row of rows) {
    lines.push(row.map((cell) => escapeCsvCell(cell)).join(","));
  }
  return `${lines.join("\n")}\n`;
}

function escapeMarkdownCell(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  return String(value).replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

export function formatMarkdownTable(headers: string[], rows: unknown[][]): string {
  const headerLine = `| ${headers.map((h) => escapeMarkdownCell(h)).join(" | ")} |`;
  const separatorLine = `| ${headers.map(() => "---").join(" | ")} |`;
  const bodyLines = rows.map(
    (row) => `| ${row.map((cell) => escapeMarkdownCell(cell)).join(" | ")} |`
  );
  return [headerLine, separatorLine, ...bodyLines].join("\n");
}

export interface StandardExportConfig {
  program: string;
  programName: string;
  activities: ActivityRecord[];
  format: ExportFormat;
  headers: string[];
  mapRow: (activity: ActivityRecord) => unknown[];
  mapJsonRecord?: (activity: ActivityRecord) => Record<string, unknown>;
  options?: { quarter?: string; from?: string; to?: string };
  portalUrl?: string;
  notes?: string[];
}

function filterExportActivities(
  activities: ActivityRecord[],
  options?: { quarter?: string; from?: string; to?: string }
): ActivityRecord[] {
  let items = [...activities];
  if (options?.quarter) {
    const q = options.quarter.trim().toUpperCase();
    items = items.filter((item) => getQuarter(item.activityDate).toUpperCase() === q);
  }
  if (options?.from) {
    const from = options.from;
    items = items.filter((item) => item.activityDate >= from);
  }
  if (options?.to) {
    const to = options.to;
    items = items.filter((item) => item.activityDate <= to);
  }
  return items.sort((a, b) => b.activityDate.localeCompare(a.activityDate));
}

function buildPeriodSlug(options?: { quarter?: string; from?: string; to?: string }): string {
  if (options?.quarter) {
    return options.quarter.toLowerCase();
  }
  if (options?.from && options?.to) {
    return `${options.from}-to-${options.to}`;
  }
  if (options?.from) {
    return `since-${options.from}`;
  }
  return "all";
}

function buildMarkdownReport(
  programName: string,
  summary: ReportSummary,
  headers: string[],
  rows: unknown[][],
  portalUrl?: string,
  notes?: string[]
): string {
  const lines: string[] = [];
  lines.push(`# ${programName} Activity Report`);
  lines.push("");

  if (portalUrl) {
    lines.push(`Portal: ${portalUrl}`);
    lines.push("");
  }

  lines.push("## Summary");
  lines.push("");
  lines.push(
    formatMarkdownTable(
      ["Metric", "Value"],
      [
        ["Total Activities", summary.totalActivities],
        ["Total Reach", summary.totalReach],
        ["Date Range", summary.dateRange.from && summary.dateRange.to ? `${summary.dateRange.from} to ${summary.dateRange.to}` : "N/A"],
      ]
    )
  );
  lines.push("");

  const quarterEntries = Object.entries(summary.byQuarter).sort(([a], [b]) => b.localeCompare(a));
  if (quarterEntries.length > 0) {
    lines.push("## Quarterly Rollup");
    lines.push("");
    lines.push(
      formatMarkdownTable(
        ["Quarter", "Activities", "Reach"],
        quarterEntries.map(([quarter, stats]) => [quarter, stats.count, stats.reach])
      )
    );
    lines.push("");
  }

  if (notes && notes.length > 0) {
    lines.push("## Notes");
    lines.push("");
    for (const note of notes) {
      lines.push(`- ${note}`);
    }
    lines.push("");
  }

  lines.push("## Activities");
  lines.push("");
  if (rows.length === 0) {
    lines.push("No activities matched the requested filters.");
  } else {
    lines.push(formatMarkdownTable(headers, rows));
  }
  lines.push("");

  return lines.join("\n");
}

export function buildStandardExport(config: StandardExportConfig): AdapterExportResult {
  const filtered = filterExportActivities(config.activities, config.options);
  const summary = summarizeActivities(filtered);
  const periodSlug = buildPeriodSlug(config.options);
  const ext = config.format === "markdown" ? "md" : config.format;
  const filename = `${config.program}-${periodSlug}.${ext}`;
  const rows = filtered.map((activity) => config.mapRow(activity));

  let content: string;
  if (config.format === "csv") {
    content = formatCsv(config.headers, rows);
  } else if (config.format === "json") {
    const records = filtered.map((activity) =>
      config.mapJsonRecord
        ? config.mapJsonRecord(activity)
        : {
            id: activity.id,
            title: activity.title,
            activityType: activity.activityType,
            contentType: activity.contentType ?? "Other",
            activityDate: activity.activityDate,
            quarter: getQuarter(activity.activityDate),
            url: activity.url ?? "",
            reach: getActivityReach(activity),
            tags: activity.tags,
            programs: activity.programs,
            status: activity.status,
            description: activity.description,
          }
    );
    content = `${JSON.stringify(
      {
        program: config.program,
        programName: config.programName,
        portalUrl: config.portalUrl,
        count: filtered.length,
        summary,
        activities: records,
      },
      null,
      2
    )}\n`;
  } else {
    content = buildMarkdownReport(
      config.programName,
      summary,
      config.headers,
      rows,
      config.portalUrl,
      config.notes
    );
  }

  return {
    program: config.program,
    format: config.format,
    filename,
    content,
    count: filtered.length,
    summary,
  };
}
