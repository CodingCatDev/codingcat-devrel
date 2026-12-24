import { getActivityReach, getQuarter } from "../core/ledger.js";
import type {
  ActivityRecord,
  AdapterExportResult,
  AdapterValidationResult,
  DevRelAdapter,
  ExportFormat,
} from "../core/types.js";
import { buildStandardExport } from "./utils.js";

function mapGitHubContributionType(activity: ActivityRecord): string {
  switch (activity.activityType) {
    case "public-speaking":
      return "Speaking";
    case "workshop":
      return "Workshop";
    case "open-source":
      return "Open Source";
    case "mentoring":
      return "Mentoring";
    case "community":
      return "Community";
    default:
      if (activity.contentType === "Videos") return "Video";
      if (activity.contentType === "Podcasts") return "Podcast";
      if (activity.contentType === "Courses") return "Course";
      if (activity.contentType === "Code contribution") return "Open Source";
      return "Article / Blog Post";
  }
}

export const githubStarsAdapter: DevRelAdapter = {
  id: "github-stars",
  name: "GitHub Stars",
  mode: "structured-export",
  description:
    "Exports open-source contributions, public talks, videos, Podcasts, and Blog Posts for the GitHub Stars portal.",
  portalUrl: "https://stars.github.com/",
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
    if (!activity.url) {
      errors.push("GitHub Stars contributions require a public reference URL.");
    }
    if (!activity.description) {
      warnings.push("Adding a short description helps reviewers understand contribution impact.");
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
        "Contribution Type",
        "Title",
        "Date",
        "Quarter",
        "URL",
        "Reach / Stars",
        "PRs",
        "Tags",
        "Description",
      ],
      mapRow: (activity) => [
        mapGitHubContributionType(activity),
        activity.title,
        activity.activityDate,
        getQuarter(activity.activityDate),
        activity.url ?? "",
        getActivityReach(activity),
        activity.metrics.prs ?? 0,
        activity.tags.join("; "),
        activity.description,
      ],
      notes: [
        "Includes open-source repositories, public talks, Courses, Podcasts, and Blog Posts for GitHub Stars contribution logs.",
      ],
    });
  },
};
