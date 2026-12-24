import { getActivityReach, getQuarter } from "../core/ledger.js";
import type {
  ActivityRecord,
  AdapterExportResult,
  AdapterValidationResult,
  DevRelAdapter,
  ExportFormat,
} from "../core/types.js";
import { buildStandardExport } from "./utils.js";

const AWS_TOPIC_REGEX =
  /\b(aws|amazon|lambda|dynamodb|amplify|bedrock|sagemaker|cloudfront|cloudformation|cdk|step functions|appsync|ecs|eks|s3|ec2)\b/i;

function mapAwsCategory(activity: ActivityRecord): string {
  switch (activity.activityType) {
    case "public-speaking":
      return "Public Speaking";
    case "workshop":
      return "Workshop";
    case "mentoring":
      return "Mentoring";
    case "open-source":
      return "Open Source";
    case "product-feedback-given":
      return "Product Feedback";
    case "community":
      return "Community Leadership";
    default:
      if (activity.contentType === "Videos") return "Video";
      if (activity.contentType === "Podcasts") return "Podcast";
      if (activity.contentType === "Courses") return "Course";
      if (activity.contentType === "Books") return "Book";
      return "Blog Post";
  }
}

export const awsCommunityBuildersAdapter: DevRelAdapter = {
  id: "aws-cb",
  name: "AWS Community Builders",
  mode: "structured-export",
  description:
    "Exports validated CSV, JSON, and Markdown activity sheets formatted for the AWS Community Builders content submission portal.",
  portalUrl: "https://aws.amazon.com/developer/community/community-builders/",
  supportedFormats: ["csv", "json", "markdown"],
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
      errors.push("AWS Community Builders content submissions require a public URL.");
    }

    const haystack = `${activity.title} ${activity.description} ${activity.tags.join(" ")}`;
    if (!AWS_TOPIC_REGEX.test(haystack)) {
      warnings.push("No AWS service or topic keywords detected in title, description, or tags.");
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
        "Content Type",
        "Title",
        "URL",
        "Publish Date",
        "Quarter",
        "AWS Services / Topics",
        "Reach / Views",
        "Description",
      ],
      mapRow: (activity) => [
        mapAwsCategory(activity),
        activity.title,
        activity.url ?? "",
        activity.activityDate,
        getQuarter(activity.activityDate),
        activity.tags.join("; "),
        getActivityReach(activity),
        activity.description,
      ],
      notes: [
        "Upload or copy rows into the AWS Community Builders annual renewal portal.",
      ],
    });
  },
};

export const awsHeroesAdapter: DevRelAdapter = {
  id: "aws-heroes",
  name: "AWS Heroes",
  mode: "structured-export",
  description:
    "Builds quarterly impact rollups and structured CSV, JSON, and Markdown exports for AWS Heroes reporting.",
  portalUrl: "https://aws.amazon.com/developer/community/heroes/",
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
    if (getActivityReach(activity) === 0) {
      warnings.push("Adding reach or attendee metrics improves AWS Heroes quarterly rollups.");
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
        "Quarter",
        "Category",
        "Title",
        "Date",
        "URL",
        "Impact / Reach",
        "Event Format",
        "Location",
        "Notes",
      ],
      mapRow: (activity) => {
        const location = [activity.city, activity.country].filter(Boolean).join(", ");
        return [
          getQuarter(activity.activityDate),
          mapAwsCategory(activity),
          activity.title,
          activity.activityDate,
          activity.url ?? "",
          getActivityReach(activity),
          activity.eventFormat ?? "",
          location,
          activity.whyIsSignificant ?? activity.description,
        ];
      },
      notes: [
        "Grouped with quarterly rollup totals for AWS Heroes quarterly check-ins.",
      ],
    });
  },
};
