import { getActivityReach, getQuarter } from "../core/ledger.js";
import type {
  ActivityRecord,
  AdapterExportResult,
  AdapterValidationResult,
  DevRelAdapter,
  ExportFormat,
} from "../core/types.js";
import { buildStandardExport } from "./utils.js";

function classifyCloudflareProduct(activity: ActivityRecord): string {
  const haystack = `${activity.title} ${activity.description} ${activity.tags.join(" ")}`;
  if (/workers ai|ai gateway/i.test(haystack)) return "Workers AI";
  if (/\bd1\b|hyperdrive/i.test(haystack)) return "D1 / Databases";
  if (/\br2\b/i.test(haystack)) return "R2 Storage";
  if (/durable objects/i.test(haystack)) return "Durable Objects";
  if (/cloudflare pages|\bpages\b/i.test(haystack)) return "Pages";
  if (/workers|wrangler|miniflare/i.test(haystack)) return "Workers";
  return "Cloudflare Developer Platform";
}

export const cloudflareChampionsAdapter: DevRelAdapter = {
  id: "cloudflare",
  name: "Cloudflare Champions",
  mode: "structured-export",
  description:
    "Generates Workers, Pages, D1, R2, and Workers AI content rollups and reach reports for Cloudflare Champions.",
  portalUrl: "https://developers.cloudflare.com/champions/",
  supportedFormats: ["markdown", "csv", "json"],
  supportsDirectSubmit: false,

  validate(activity: ActivityRecord): AdapterValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!activity.title || activity.title.trim().length < 3) {
      errors.push("Title must be at least 3 characters.");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(activity.activityDate)) {
      errors.push("activityDate must use YYYY-MM-DD format.");
    }
    if (activity.activityType === "content-creation" && !activity.url) {
      errors.push("Cloudflare Champions content reports require a public URL.");
    }

    const haystack = `${activity.title} ${activity.description} ${activity.tags.join(" ")}`;
    if (!/\b(cloudflare|workers|pages|d1|r2|wrangler|durable objects)\b/i.test(haystack)) {
      warnings.push("No Cloudflare product keywords found; activity will map to Cloudflare Developer Platform.");
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
    };
  },

  formatExport(
    activities: ActivityRecord[],
    format: ExportFormat,
    options?: { quarter?: string; from?: string; to?: string }
  ): AdapterExportResult {
    return buildStandardExport({
      program: this.id,
      programName: this.name,
      portalUrl: this.portalUrl,
      activities,
      format,
      options,
      headers: [
        "Product Area",
        "Content Type",
        "Title",
        "Date",
        "Quarter",
        "URL",
        "Reach",
        "Tags",
        "Description",
      ],
      mapRow: (activity) => [
        classifyCloudflareProduct(activity),
        activity.contentType ?? activity.activityType,
        activity.title,
        activity.activityDate,
        getQuarter(activity.activityDate),
        activity.url ?? "",
        getActivityReach(activity),
        activity.tags.join("; "),
        activity.description,
      ],
      notes: [
        "Categorizes Workers, Pages, D1, R2, Durable Objects, and Workers AI community reach.",
      ],
    });
  },
};
