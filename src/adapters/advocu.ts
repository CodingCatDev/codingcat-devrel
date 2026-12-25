import { getActivityReach, getQuarter } from "../core/ledger.js";
import {
  ADVOCU_DRAFTS_URL,
  type ActivityRecord,
  type ActivityType,
  type AdapterExportResult,
  type AdapterSubmitItemResult,
  type AdapterSubmitOptions,
  type AdapterSubmitResult,
  type AdapterSubmitSkippedItem,
  type AdapterValidationResult,
  type ContentType,
  type DevRelAdapter,
  type ExportFormat,
} from "../core/types.js";
import { buildStandardExport } from "./utils.js";

export { ADVOCU_DRAFTS_URL };
export const DEFAULT_ADVOCU_API_URL = "https://api.advocu.com/personal-api/v1/gde";
export const DEFAULT_GDE_MIN_AGE_DAYS = 14;
export const DEFAULT_GDE_MIN_REACH = 50;
export const DEFAULT_PATCH_MIN_MULTIPLIER = 2;
export const DEFAULT_PATCH_MIN_DELTA = 500;

export const ADVOCU_DRAFT_TYPES = [
  "content-creation",
  "public-speaking",
  "workshop",
  "mentoring",
  "product-feedback-given",
  "interaction-with-googlers",
  "stories",
] as const;

export type AdvocuDraftType = (typeof ADVOCU_DRAFT_TYPES)[number];

const ADVOCU_TAG_RULES: Array<[RegExp, string]> = [
  [/firebase/i, "Firebase"],
  [/genkit/i, "Firebase - Genkit"],
  [
    /web[- ]?ai|built[- ]?in[- ]?ai|prompt api|summarizer api|translator api/i,
    "Web - AI for Web Developers",
  ],
  [/webmcp|devtools|chrome/i, "Web - DevTools & Browser Automation"],
  [/gemini/i, "AI - Gemini"],
  [/gemma/i, "AI - Gemma"],
  [/ai[- ]?studio/i, "AI - AI Studio"],
  [/adk|agent development kit/i, "AI - Agent Development Kit (ADK)"],
  [/mediapipe/i, "AI - MediaPipe"],
  [/on[- ]?device/i, "AI - On-Device AI"],
  [/vertex/i, "AI - Vertex AI"],
  [/tensorflow|keras/i, "AI - TensorFlow & Keras"],
  [/google[- ]?cloud|cloud[- ]?run|bigquery|gke|kubernetes/i, "Google Cloud"],
  [/google[- ]?workspace|apps[- ]?script/i, "Google Workspace"],
  [/google[- ]?maps/i, "Google Maps Platform"],
  [/angular/i, "Angular"],
  [/android|kotlin/i, "Android"],
  [/flutter|dart/i, "Flutter"],
  [/golang|\bgo\b/i, "Go"],
  [
    /webgpu|\bweb\b|astro|next\.?js|react|typescript|javascript|css|html/i,
    "Web",
  ],
  [/\bai\b|agent|llm|mcp/i, "AI"],
];

export function mapToAdvocuTags(haystack: string): string[] {
  const tags: string[] = [];
  for (const [pattern, tag] of ADVOCU_TAG_RULES) {
    if (pattern.test(haystack) && !tags.includes(tag)) {
      tags.push(tag);
    }
    if (tags.length >= 5) {
      break;
    }
  }
  return tags.length > 0 ? tags : ["Web"];
}

export function resolveAdvocuDraftType(activityType: ActivityType): AdvocuDraftType {
  if ((ADVOCU_DRAFT_TYPES as readonly string[]).includes(activityType)) {
    return activityType as AdvocuDraftType;
  }
  return "content-creation";
}

function mapContentTypeForAdvocu(contentType?: ContentType): string {
  switch (contentType) {
    case "Articles":
    case "Books":
    case "Code contribution":
    case "Demos":
    case "Newsletters":
    case "Podcasts":
    case "Videos":
    case "Other":
      return contentType;
    case "Courses":
    case "Talks":
      return "Videos";
    default:
      return "Articles";
  }
}

export interface AdvocuBuiltPayload {
  draftType: AdvocuDraftType;
  payload: Record<string, unknown>;
}

export function buildAdvocuPayload(activity: ActivityRecord): AdvocuBuiltPayload {
  const draftType = resolveAdvocuDraftType(activity.activityType);
  const haystack = [activity.title, activity.description, activity.tags.join(" ")].join(" ");
  const tags =
    activity.tags.length > 0 ? activity.tags.slice(0, 5) : mapToAdvocuTags(haystack);

  const base: Record<string, unknown> = {
    title: activity.title.slice(0, 200),
    description: (activity.description || activity.title).slice(0, 2000),
    activityDate: activity.activityDate,
    tags,
    private: Boolean(activity.private),
  };

  if (draftType === "content-creation") {
    const baseReaders =
      activity.metrics.readers ??
      activity.metrics.views ??
      activity.metrics.impact ??
      0;
    const combinedReaders = baseReaders + (activity.metrics.crossPostViews ?? 0);
    const readers = combinedReaders > 0 ? combinedReaders : 1;
    const payload: Record<string, unknown> = {
      ...base,
      contentType: mapContentTypeForAdvocu(activity.contentType),
      metrics: { readers },
    };
    if (activity.url) {
      payload.activityUrl = activity.url;
    }
    if (activity.additionalInfo) {
      payload.additionalInfo = activity.additionalInfo;
    }
    return { draftType, payload };
  }

  if (draftType === "public-speaking" || draftType === "workshop") {
    const attendees =
      activity.metrics.attendees ??
      activity.metrics.views ??
      1;
    const metrics: Record<string, number> = { attendees };
    if (activity.metrics.inPersonAttendees !== undefined) {
      metrics.inPersonAttendees = activity.metrics.inPersonAttendees;
    }
    const payload: Record<string, unknown> = {
      ...base,
      eventFormat: activity.eventFormat ?? "Virtual",
      metrics,
    };
    if (activity.country) {
      payload.country = activity.country;
    }
    if (activity.city) {
      payload.city = activity.city;
    }
    if (activity.cityState) {
      payload.cityState = activity.cityState;
    }
    if (activity.cityPlaceId) {
      payload.cityPlaceId = activity.cityPlaceId;
    }
    if (activity.url) {
      payload.activityUrl = activity.url;
    }
    if (activity.additionalInfo) {
      payload.additionalInfo = activity.additionalInfo;
    }
    return { draftType, payload };
  }

  if (draftType === "mentoring") {
    const attendees = activity.metrics.attendees ?? 1;
    const payload: Record<string, unknown> = {
      ...base,
      eventFormat: activity.eventFormat ?? "Virtual",
      metrics: { attendees },
    };
    if (activity.country) {
      payload.country = activity.country;
    }
    if (activity.city) {
      payload.city = activity.city;
    }
    if (activity.url) {
      payload.activityUrl = activity.url;
    }
    if (activity.additionalInfo) {
      payload.additionalInfo = activity.additionalInfo;
    }
    return { draftType, payload };
  }

  if (draftType === "product-feedback-given") {
    const timeSpent = activity.metrics.timeSpent ?? 30;
    const payload: Record<string, unknown> = {
      ...base,
      productDescription: (
        activity.productDescription ||
        activity.description ||
        activity.title
      ).slice(0, 500),
      metrics: { timeSpent },
    };
    if (activity.additionalInfo) {
      payload.additionalInfo = activity.additionalInfo;
    }
    if (activity.additionalLinks) {
      payload.additionalLinks = activity.additionalLinks;
    }
    return { draftType, payload };
  }

  if (draftType === "interaction-with-googlers") {
    const timeSpent = activity.metrics.timeSpent ?? 30;
    const payload: Record<string, unknown> = {
      ...base,
      interactionFormat: activity.interactionFormat ?? "Meeting",
      interactionType: activity.interactionType ?? "Product Feedback",
      metrics: { timeSpent },
    };
    if (activity.additionalInfo) {
      payload.additionalInfo = activity.additionalInfo;
    }
    if (activity.additionalLinks) {
      payload.additionalLinks = activity.additionalLinks;
    }
    return { draftType, payload };
  }

  // stories
  const impact =
    activity.metrics.impact ??
    activity.metrics.readers ??
    activity.metrics.views ??
    activity.metrics.attendees ??
    1;
  const payload: Record<string, unknown> = {
    ...base,
    whyIsSignificant: (
      activity.whyIsSignificant ||
      activity.description ||
      activity.title
    ).slice(0, 2000),
    significanceType: activity.significanceType ?? "Community Impact",
    metrics: { impact },
  };
  if (activity.url) {
    payload.activityUrl = activity.url;
  }
  if (activity.additionalLinks) {
    payload.additionalLinks = activity.additionalLinks;
  }
  return { draftType, payload };
}

export interface AdvocuApiRequestOptions {
  token?: string;
  apiUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface AdvocuSubmitOptions extends AdapterSubmitOptions {
  fetchImpl?: typeof fetch;
  retryDelayMs?: number;
}

function resolveApiUrl(apiUrl?: string): string {
  return (apiUrl || process.env.ADVOCU_API_URL || DEFAULT_ADVOCU_API_URL).replace(/\/+$/, "");
}

function resolveToken(token?: string): string {
  const candidate = (token || process.env.ADVOCU_ACCESS_TOKEN || "").trim();
  if (!candidate || candidate.startsWith("REPLACE_WITH_")) {
    return "";
  }
  return candidate;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function computeActivityAgeDays(activityDate: string, now: Date = new Date()): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(activityDate.trim());
  const parsedMs = match
    ? Date.UTC(
        Number.parseInt(match[1]!, 10),
        Number.parseInt(match[2]!, 10) - 1,
        Number.parseInt(match[3]!, 10)
      )
    : Date.parse(activityDate);

  if (Number.isNaN(parsedMs)) {
    return 0;
  }

  const nowDayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.floor((nowDayMs - parsedMs) / 86_400_000);
}

export async function patchEligibleAdvocuMetrics(
  activities: ActivityRecord[],
  options: AdvocuSubmitOptions
): Promise<AdapterSubmitResult> {
  const isDryRun = options.dryRun !== false;
  const token = resolveToken(options.token);
  const apiUrl = options.apiUrl;
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? new Date();

  const results: AdapterSubmitItemResult[] = [];
  const skipped: AdapterSubmitSkippedItem[] = [];
  let succeeded = 0;
  let failed = 0;

  for (const activity of activities) {
    const reach = getActivityReach(activity);
    const ageDays = computeActivityAgeDays(activity.activityDate, now);
    const advocuId = activity.externalIds?.advocu?.trim();
    const draftType = resolveAdvocuDraftType(activity.activityType);

    if (!advocuId) {
      skipped.push({
        activityId: activity.id,
        title: activity.title,
        reason: "not yet submitted to Advocu (missing externalIds.advocu)",
        reach,
        ageDays,
      });
      continue;
    }

    const previousReported = activity.lastAdvocuReportedReach;
    if (previousReported === undefined) {
      skipped.push({
        activityId: activity.id,
        title: activity.title,
        reason: "missing lastAdvocuReportedReach baseline for PATCH comparison",
        reach,
        ageDays,
      });
      continue;
    }

    const delta = reach - previousReported;
    const meetsMultiplier =
      previousReported === 0
        ? reach >= DEFAULT_PATCH_MIN_DELTA
        : reach >= previousReported * DEFAULT_PATCH_MIN_MULTIPLIER;
    const meetsDelta = delta >= DEFAULT_PATCH_MIN_DELTA;

    if (!meetsMultiplier || !meetsDelta) {
      skipped.push({
        activityId: activity.id,
        title: activity.title,
        reason:
          "reach growth below PATCH threshold (requires >= 2x and >= +500 over lastAdvocuReportedReach)",
        reach,
        ageDays,
      });
      continue;
    }

    const built = buildAdvocuPayload(activity);
    const patchPayload: Record<string, unknown> = {
      metrics: built.payload.metrics,
    };

    if (isDryRun) {
      succeeded += 1;
      results.push({
        activityId: activity.id,
        title: activity.title,
        url: activity.url,
        draftType,
        dryRun: true,
        submitted: false,
        remoteId: advocuId,
        payload: patchPayload,
      });
      continue;
    }

    if (!token) {
      failed += 1;
      results.push({
        activityId: activity.id,
        title: activity.title,
        url: activity.url,
        draftType,
        dryRun: false,
        submitted: false,
        remoteId: advocuId,
        payload: patchPayload,
        error: "ADVOCU_ACCESS_TOKEN is not configured.",
      });
      continue;
    }

    try {
      await patchAdvocuActivity(advocuId, patchPayload, {
        token,
        apiUrl,
        fetchImpl: fetchFn,
      });
      succeeded += 1;
      results.push({
        activityId: activity.id,
        title: activity.title,
        url: activity.url,
        draftType,
        dryRun: false,
        submitted: true,
        remoteId: advocuId,
        payload: patchPayload,
      });
    } catch (error) {
      failed += 1;
      results.push({
        activityId: activity.id,
        title: activity.title,
        url: activity.url,
        draftType,
        dryRun: false,
        submitted: false,
        remoteId: advocuId,
        payload: patchPayload,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    program: "gde",
    dryRun: isDryRun,
    attempted: results.length,
    succeeded,
    failed,
    results,
    skipped,
    draftsPortalUrl: ADVOCU_DRAFTS_URL,
  };
}

export async function fetchAdvocuActivities(
  options: AdvocuApiRequestOptions & { page?: number; limit?: number } = {}
): Promise<unknown> {
  const token = resolveToken(options.token);
  if (!token) {
    throw new Error("ADVOCU_ACCESS_TOKEN is required to fetch Advocu activities.");
  }

  const baseUrl = resolveApiUrl(options.apiUrl);
  const url = new URL(`${baseUrl}/activities`);
  if (options.page !== undefined) {
    url.searchParams.set("page", String(options.page));
  }
  if (options.limit !== undefined) {
    url.searchParams.set("limit", String(options.limit));
  }

  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const response = await fetchFn(url.toString(), {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Advocu GET /activities failed (${response.status}): ${body.slice(0, 300)}`);
  }

  return response.json();
}

export async function patchAdvocuActivity(
  id: string,
  patch: Record<string, unknown>,
  options: AdvocuApiRequestOptions = {}
): Promise<unknown> {
  const token = resolveToken(options.token);
  if (!token) {
    throw new Error("ADVOCU_ACCESS_TOKEN is required to update an Advocu activity.");
  }

  const baseUrl = resolveApiUrl(options.apiUrl);
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const response = await fetchFn(`${baseUrl}/activities/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(patch),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Advocu PATCH /activities/${id} failed (${response.status}): ${body.slice(0, 300)}`
    );
  }

  const text = await response.text();
  if (!text.trim()) {
    return { updated: true, id };
  }
  try {
    return JSON.parse(text);
  } catch {
    return { updated: true, id };
  }
}

async function postDraftWithRetry(
  endpoint: string,
  token: string,
  payload: Record<string, unknown>,
  fetchFn: typeof fetch,
  retryDelayMs: number,
  allowRetry = true
): Promise<{ ok: boolean; status: number; remoteId?: string; error?: string }> {
  const response = await fetchFn(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (response.status === 429 && allowRetry) {
    const retryAfterHeader = response.headers?.get?.("retry-after");
    const retrySeconds = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : Number.NaN;
    const delayMs = Number.isFinite(retrySeconds) && retrySeconds >= 0
      ? Math.min(retrySeconds * 1000, retryDelayMs)
      : retryDelayMs;
    await sleep(delayMs);
    return postDraftWithRetry(endpoint, token, payload, fetchFn, retryDelayMs, false);
  }

  const rawText = await response.text();
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      error: `Advocu API ${response.status}: ${rawText.slice(0, 300)}`,
    };
  }

  let remoteId: string | undefined;
  if (rawText.trim()) {
    try {
      const parsed = JSON.parse(rawText) as { id?: string | number; data?: { id?: string | number } };
      const rawId = parsed.id ?? parsed.data?.id;
      if (rawId !== undefined && rawId !== null) {
        remoteId = String(rawId);
      }
    } catch {
      // Non-JSON 200/201 response body is still treated as success.
    }
  }

  return { ok: true, status: response.status, remoteId };
}

export const advocuAdapter: DevRelAdapter & {
  submit: (
    activities: ActivityRecord[],
    options: AdvocuSubmitOptions
  ) => Promise<AdapterSubmitResult>;
} = {
  id: "gde",
  name: "Google Developer Experts (Advocu)",
  mode: "hybrid",
  description:
    "Submits validated activity drafts to the Advocu GDE Personal API across all 7 draft types and exports structured Markdown, CSV, and JSON reports.",
  portalUrl: "https://gde.advocu.com",
  supportedFormats: ["markdown", "csv", "json"],
  supportsDirectSubmit: true,

  validate(activity: ActivityRecord): AdapterValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const draftType = resolveAdvocuDraftType(activity.activityType);

    if (!activity.title || activity.title.trim().length < 3) {
      errors.push("Title must be at least 3 characters.");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(activity.activityDate)) {
      errors.push("activityDate must use YYYY-MM-DD format.");
    }
    if (draftType === "content-creation" && !activity.url) {
      errors.push("Content creation drafts require an activity URL.");
    }
    if (
      (draftType === "public-speaking" || draftType === "workshop") &&
      (activity.eventFormat === "In-Person" || activity.eventFormat === "Hybrid") &&
      (!activity.country || !activity.city)
    ) {
      warnings.push("In-Person or Hybrid speaking events should include country and city.");
    }
    if (draftType === "stories" && !activity.whyIsSignificant && !activity.description) {
      errors.push("Stories drafts require whyIsSignificant or a description.");
    }
    if ((activity.description ?? "").trim().length < 40) {
      warnings.push(
        "Description is under 40 characters; explain what was built or taught, the Google technology connection, and the audience reached."
      );
    }
    if (activity.tags.length === 0) {
      warnings.push("No tags provided; Advocu tags will be inferred automatically.");
    }
    if (getActivityReach(activity) === 0 && draftType !== "product-feedback-given" && draftType !== "interaction-with-googlers") {
      warnings.push("No reach metrics recorded; Advocu draft payload will default reach to 1.");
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
        "Draft Type",
        "Content Type",
        "Title",
        "Date",
        "Quarter",
        "URL",
        "Advocu Tags",
        "Reach",
        "Status",
      ],
      mapRow: (activity) => {
        const built = buildAdvocuPayload(activity);
        const tags = Array.isArray(built.payload.tags)
          ? (built.payload.tags as string[]).join("; ")
          : "";
        return [
          built.draftType,
          activity.contentType ?? "Other",
          activity.title,
          activity.activityDate,
          getQuarter(activity.activityDate),
          activity.url ?? "",
          tags,
          getActivityReach(activity),
          activity.status,
        ];
      },
      mapJsonRecord: (activity) => {
        const built = buildAdvocuPayload(activity);
        return {
          id: activity.id,
          draftType: built.draftType,
          quarter: getQuarter(activity.activityDate),
          status: activity.status,
          payload: built.payload,
        };
      },
      notes: [
        "Run submit with dryRun enabled before sending live drafts to the Advocu GDE Personal API.",
      ],
    });
  },

  async submit(
    activities: ActivityRecord[],
    options: AdvocuSubmitOptions
  ): Promise<AdapterSubmitResult> {
    if (options.patchOnly === true) {
      return patchEligibleAdvocuMetrics(activities, options);
    }

    const isDryRun = options.dryRun !== false;
    const baseUrl = resolveApiUrl(options.apiUrl);
    const token = resolveToken(options.token);
    const fetchFn = options.fetchImpl ?? globalThis.fetch;
    const retryDelayMs = options.retryDelayMs ?? 60000;
    const now = options.now ?? new Date();
    const minAgeDays = options.includeMaturing
      ? 0
      : (options.minAgeDays ?? DEFAULT_GDE_MIN_AGE_DAYS);
    const minReach = options.minReach ?? DEFAULT_GDE_MIN_REACH;
    const skipCrossPosts = options.skipCrossPosts !== false;

    const results: AdapterSubmitItemResult[] = [];
    const skipped: AdapterSubmitSkippedItem[] = [];
    let succeeded = 0;
    let failed = 0;

    for (const activity of activities) {
      const reach = getActivityReach(activity);
      const ageDays = computeActivityAgeDays(activity.activityDate, now);
      const draftType = resolveAdvocuDraftType(activity.activityType);

      if (skipCrossPosts && (activity.isCrossPost || Boolean(activity.canonicalParentId))) {
        skipped.push({
          activityId: activity.id,
          title: activity.title,
          reason:
            "cross-post mirror (roll views into canonical parent instead of submitting separately per GDE guidelines)",
          reach,
          ageDays,
        });
        continue;
      }

      if (minAgeDays > 0 && ageDays < minAgeDays) {
        skipped.push({
          activityId: activity.id,
          title: activity.title,
          reason:
            minAgeDays === DEFAULT_GDE_MIN_AGE_DAYS
              ? "maturing (wait 14 days for view counts to settle per GDE guidelines)"
              : `maturing (wait ${minAgeDays} days for view counts to settle per GDE guidelines)`,
          reach,
          ageDays,
        });
        continue;
      }

      if (draftType === "content-creation" && minReach > 0 && reach < minReach) {
        skipped.push({
          activityId: activity.id,
          title: activity.title,
          reason:
            minReach === DEFAULT_GDE_MIN_REACH
              ? "below 50 real audience floor per GDE guidelines"
              : `below ${minReach} real audience floor per GDE guidelines`,
          reach,
          ageDays,
        });
        continue;
      }

      const validation = this.validate(activity);
      const { payload } = buildAdvocuPayload(activity);

      if (!validation.valid) {
        failed += 1;
        results.push({
          activityId: activity.id,
          title: activity.title,
          url: activity.url,
          draftType,
          dryRun: isDryRun,
          submitted: false,
          payload,
          error: validation.errors.join(" "),
        });
        continue;
      }

      if (isDryRun) {
        succeeded += 1;
        results.push({
          activityId: activity.id,
          title: activity.title,
          url: activity.url,
          draftType,
          dryRun: true,
          submitted: false,
          payload,
        });
        continue;
      }

      if (!token) {
        failed += 1;
        results.push({
          activityId: activity.id,
          title: activity.title,
          url: activity.url,
          draftType,
          dryRun: false,
          submitted: false,
          payload,
          error: "ADVOCU_ACCESS_TOKEN is not configured.",
        });
        continue;
      }

      const endpoint = `${baseUrl}/activity-drafts/${draftType}`;
      try {
        const res = await postDraftWithRetry(endpoint, token, payload, fetchFn, retryDelayMs);
        if (res.ok) {
          succeeded += 1;
          results.push({
            activityId: activity.id,
            title: activity.title,
            url: activity.url,
            draftType,
            dryRun: false,
            submitted: true,
            remoteId: res.remoteId,
            payload,
          });
        } else {
          failed += 1;
          results.push({
            activityId: activity.id,
            title: activity.title,
            url: activity.url,
            draftType,
            dryRun: false,
            submitted: false,
            payload,
            error: res.error,
          });
        }
      } catch (error) {
        failed += 1;
        results.push({
          activityId: activity.id,
          title: activity.title,
          url: activity.url,
          draftType,
          dryRun: false,
          submitted: false,
          payload,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return {
      program: this.id,
      dryRun: isDryRun,
      attempted: results.length,
      succeeded,
      failed,
      results,
      skipped,
      draftsPortalUrl: ADVOCU_DRAFTS_URL,
    };
  },
};
