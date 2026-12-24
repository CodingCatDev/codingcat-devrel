import { getActivityReach, getQuarter } from "../core/ledger.js";
import type {
  ActivityRecord,
  AdapterExportResult,
  AdapterValidationResult,
  DevRelAdapter,
  ExportFormat,
} from "../core/types.js";
import { buildStandardExport } from "./utils.js";

export interface ProgramAdapterConfig {
  id: string;
  name: string;
  description: string;
  portalUrl?: string;
  supportedFormats?: ExportFormat[];
  requireUrlForContent?: boolean;
  topicPattern?: RegExp;
  topicWarning?: string;
  notes?: string[];
  headers?: string[];
  mapRow?: (activity: ActivityRecord) => unknown[];
}

export function createProgramAdapter(config: ProgramAdapterConfig): DevRelAdapter {
  const supportedFormats: ExportFormat[] = config.supportedFormats ?? [
    "markdown",
    "csv",
    "json",
  ];
  const headers = config.headers ?? [
    "Activity Type",
    "Content Type",
    "Title",
    "Date",
    "Quarter",
    "URL",
    "Reach",
    "Tags",
    "Description",
  ];
  const mapRow =
    config.mapRow ??
    ((activity: ActivityRecord) => [
      activity.activityType,
      activity.contentType ?? "Other",
      activity.title,
      activity.activityDate,
      getQuarter(activity.activityDate),
      activity.url ?? "",
      getActivityReach(activity),
      activity.tags.join("; "),
      activity.description,
    ]);

  return {
    id: config.id,
    name: config.name,
    mode: "structured-export",
    description: config.description,
    portalUrl: config.portalUrl,
    supportedFormats,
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
      if (config.requireUrlForContent && activity.activityType === "content-creation" && !activity.url) {
        errors.push(`${config.name} content activities require a public URL.`);
      }
      if (config.topicPattern) {
        const haystack = `${activity.title} ${activity.description} ${activity.tags.join(" ")}`;
        if (!config.topicPattern.test(haystack)) {
          warnings.push(
            config.topicWarning ??
              `No ${config.name} keywords detected in title, description, or tags.`
          );
        }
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
        program: config.id,
        programName: config.name,
        portalUrl: config.portalUrl,
        activities,
        format,
        options,
        headers,
        mapRow,
        notes: config.notes,
      });
    },
  };
}

export const microsoftMvpAdapter: DevRelAdapter = createProgramAdapter({
  id: "microsoft-mvp",
  name: "Microsoft MVP",
  description:
    "Exports technical community contributions (Blog Posts, Courses, Podcasts, talks, and open source) for Microsoft MVP renewal.",
  portalUrl: "https://mvp.microsoft.com/",
  requireUrlForContent: true,
  topicPattern: /\b(microsoft|azure|typescript|playwright|vs ?code|dotnet|\.net|blazor|cosmos db|semantic kernel)\b/i,
  topicWarning: "No Microsoft or Azure topic keywords detected in this activity.",
  notes: [
    "Formatted for Microsoft MVP Portal activity entry and annual renewal review.",
  ],
});

export const sanityAmbassadorAdapter: DevRelAdapter = createProgramAdapter({
  id: "sanity-ambassador",
  name: "Sanity Ambassador",
  description:
    "Exports Sanity Studio, GROQ, Portable Text, and Content Lake Blog Posts, Courses, Podcasts, and community demos.",
  portalUrl: "https://www.sanity.io/community",
  requireUrlForContent: true,
  topicPattern: /\b(sanity|groq|portable text|content lake)\b/i,
  topicWarning: "No Sanity keywords detected in this activity.",
  notes: [
    "Tracks Sanity Ambassador advocacy across Courses, Podcasts, Blog Posts, and Diagrams.",
  ],
});

export const genericAdapter: DevRelAdapter = createProgramAdapter({
  id: "generic",
  name: "Generic DevRel Program",
  description:
    "Universal DevRel and Ambassador activity report exporter supporting Markdown, CSV, and JSON for any custom program.",
  requireUrlForContent: false,
  notes: [
    "Use createProgramAdapter() to add a dedicated adapter for your Ambassador program.",
  ],
});
