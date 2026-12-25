import { z } from "zod";

export const ActivityTypeSchema = z.enum([
  "content-creation",
  "public-speaking",
  "workshop",
  "mentoring",
  "product-feedback-given",
  "interaction-with-googlers",
  "stories",
  "open-source",
  "community",
]);
export type ActivityType = z.infer<typeof ActivityTypeSchema>;

export const ContentTypeSchema = z.enum([
  "Articles",
  "Books",
  "Code contribution",
  "Demos",
  "Newsletters",
  "Podcasts",
  "Videos",
  "Courses",
  "Talks",
  "Other",
]);
export type ContentType = z.infer<typeof ContentTypeSchema>;

export const ActivitySourceSchema = z.enum([
  "manual",
  "sanity",
  "youtube",
  "devto",
  "hashnode",
  "github",
  "advocu",
  "d1-migration",
  "other",
]);
export type ActivitySource = z.infer<typeof ActivitySourceSchema>;

export const ActivityStatusSchema = z.enum([
  "logged",
  "pending_advocu",
  "submitted",
  "exported",
  "advocu_error",
]);
export type ActivityStatus = z.infer<typeof ActivityStatusSchema>;

export const EventFormatSchema = z.enum(["In-Person", "Virtual", "Hybrid"]);
export type EventFormat = z.infer<typeof EventFormatSchema>;

export const ADVOCU_DRAFTS_URL = "https://gde.advocu.com/home/activities/drafts";

export const MetricsSnapshotSourceSchema = z.enum([
  "cloudflare",
  "youtube",
  "posthog",
  "gsc",
  "devto",
  "hashnode",
  "manual",
]);
export type MetricsSnapshotSource = z.infer<typeof MetricsSnapshotSourceSchema>;

export const MetricsSnapshotSchema = z.object({
  capturedAt: z.string(),
  source: MetricsSnapshotSourceSchema,
  readers: z.number().int().nonnegative().optional(),
  views: z.number().int().nonnegative().optional(),
  searchClicks: z.number().int().nonnegative().optional(),
  searchImpressions: z.number().int().nonnegative().optional(),
  windowDays: z.number().int().positive().optional(),
});
export type MetricsSnapshot = z.infer<typeof MetricsSnapshotSchema>;

export const ActivityMetricsSchema = z
  .object({
    readers: z.number().int().nonnegative().optional(),
    views: z.number().int().nonnegative().optional(),
    likes: z.number().int().nonnegative().optional(),
    comments: z.number().int().nonnegative().optional(),
    crossPostViews: z.number().int().nonnegative().optional(),
    searchClicks: z.number().int().nonnegative().optional(),
    searchImpressions: z.number().int().nonnegative().optional(),
    attendees: z.number().int().nonnegative().optional(),
    inPersonAttendees: z.number().int().nonnegative().optional(),
    timeSpent: z.number().int().nonnegative().optional(),
    impact: z.number().int().nonnegative().optional(),
    stars: z.number().int().nonnegative().optional(),
    prs: z.number().int().nonnegative().optional(),
  })
  .strict();
export type ActivityMetrics = z.infer<typeof ActivityMetricsSchema>;

export const ActivityRecordSchema = z.object({
  id: z.string().min(1),
  programs: z.array(z.string().min(1)).min(1),
  activityType: ActivityTypeSchema,
  contentType: ContentTypeSchema.optional(),
  title: z.string().min(3).max(200),
  description: z.string().max(2000).default(""),
  url: z.string().url().max(500).optional(),
  canonicalUrl: z.string().optional(),
  activityDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD"),
  tags: z.array(z.string()).default([]),
  metrics: ActivityMetricsSchema.default({}),
  metricsHistory: z.array(MetricsSnapshotSchema).default([]),
  canonicalParentId: z.string().optional(),
  isCrossPost: z.boolean().default(false),
  gdeCategory: z.string().optional(),
  lastAdvocuReportedReach: z.number().int().nonnegative().optional(),
  source: ActivitySourceSchema.default("manual"),
  status: ActivityStatusSchema.default("logged"),
  eventFormat: EventFormatSchema.optional(),
  country: z.string().max(100).optional(),
  city: z.string().max(100).optional(),
  cityState: z.string().max(100).optional(),
  cityPlaceId: z.string().max(500).optional(),
  additionalInfo: z.string().max(2000).optional(),
  productDescription: z.string().max(500).optional(),
  interactionFormat: z.string().max(200).optional(),
  interactionType: z.string().max(200).optional(),
  additionalLinks: z.string().max(2000).optional(),
  whyIsSignificant: z.string().max(2000).optional(),
  significanceType: z.string().max(200).optional(),
  private: z.boolean().default(false),
  externalIds: z.record(z.string(), z.string()).default({}),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ActivityRecord = z.infer<typeof ActivityRecordSchema>;

export const ActivityInputSchema = ActivityRecordSchema.omit({
  id: true,
  canonicalUrl: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  id: z.string().min(1).optional(),
  programs: z.array(z.string().min(1)).min(1).default(["generic"]),
  activityType: ActivityTypeSchema.default("content-creation"),
  description: z.string().max(2000).optional(),
  tags: z.array(z.string()).optional(),
  metrics: ActivityMetricsSchema.optional(),
  metricsHistory: z.array(MetricsSnapshotSchema).optional(),
  canonicalParentId: z.string().optional(),
  isCrossPost: z.boolean().optional(),
  gdeCategory: z.string().optional(),
  lastAdvocuReportedReach: z.number().int().nonnegative().optional(),
  source: ActivitySourceSchema.optional(),
  status: ActivityStatusSchema.optional(),
  private: z.boolean().optional(),
  externalIds: z.record(z.string(), z.string()).optional(),
});
export type ActivityInput = z.input<typeof ActivityInputSchema>;

export const LedgerFileSchema = z.object({
  version: z.literal(1),
  updatedAt: z.string(),
  activities: z.array(ActivityRecordSchema),
});
export type LedgerFile = z.infer<typeof LedgerFileSchema>;

export interface ActivityFilter {
  program?: string;
  activityType?: ActivityType;
  source?: ActivitySource;
  status?: ActivityStatus;
  from?: string;
  to?: string;
  quarter?: string;
  query?: string;
  limit?: number;
}

export type ExportFormat = "csv" | "json" | "markdown";

export interface AdapterValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface AdapterExportResult {
  program: string;
  format: ExportFormat;
  filename: string;
  content: string;
  count: number;
  summary: ReportSummary;
}

export interface AdapterSubmitOptions {
  dryRun: boolean;
  token?: string;
  apiUrl?: string;
  minAgeDays?: number;
  minReach?: number;
  skipCrossPosts?: boolean;
  includeMaturing?: boolean;
  patchOnly?: boolean;
  now?: Date;
}

export interface AdapterSubmitSkippedItem {
  activityId: string;
  title: string;
  reason: string;
  reach: number;
  ageDays: number;
}

export interface AdapterSubmitItemResult {
  activityId: string;
  title: string;
  url?: string;
  draftType: string;
  dryRun: boolean;
  submitted: boolean;
  remoteId?: string;
  payload?: Record<string, unknown>;
  error?: string;
}

export interface AdapterSubmitResult {
  program: string;
  dryRun: boolean;
  attempted: number;
  succeeded: number;
  failed: number;
  results: AdapterSubmitItemResult[];
  skipped?: AdapterSubmitSkippedItem[];
  draftsPortalUrl?: string;
}

export interface ReportSummary {
  totalActivities: number;
  totalReach: number;
  byProgram: Record<string, number>;
  byType: Record<string, number>;
  byContentType: Record<string, number>;
  byQuarter: Record<string, { count: number; reach: number }>;
  dateRange: { from?: string; to?: string };
}

export interface DevRelAdapter {
  id: string;
  name: string;
  mode: "direct-api" | "structured-export" | "hybrid";
  description: string;
  portalUrl?: string;
  supportedFormats: ExportFormat[];
  supportsDirectSubmit: boolean;
  validate(activity: ActivityRecord): AdapterValidationResult;
  formatExport(
    activities: ActivityRecord[],
    format: ExportFormat,
    options?: { quarter?: string; from?: string; to?: string }
  ): AdapterExportResult;
  submit?(
    activities: ActivityRecord[],
    options: AdapterSubmitOptions
  ): Promise<AdapterSubmitResult>;
}
