import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ActivityLedger, getActivityReach, normalizeUrl } from "./ledger.js";
import type { ActivityMetrics, ActivityRecord, MetricsSnapshot } from "./types.js";

export type MetricSyncSource = "cloudflare" | "youtube" | "posthog" | "gsc" | "crosspost";

export const ALL_METRIC_SYNC_SOURCES: readonly MetricSyncSource[] = [
  "cloudflare",
  "youtube",
  "posthog",
  "gsc",
  "crosspost",
];

export const DEFAULT_CLOUDFLARE_DOMAIN = "codingcat.dev";
export const DEFAULT_CLOUDFLARE_DAYS = 28;
export const MAX_CLOUDFLARE_DAYS = 29;
export const DEFAULT_POSTHOG_HOST = "https://us.posthog.com";

export interface SyncMetricsOptions {
  sources?: Array<MetricSyncSource>;
  days?: number;
  dryRun?: boolean;
  cloudflareZoneId?: string;
  cloudflareToken?: string;
  cloudflareDomain?: string;
  youtubeApiKey?: string;
  posthogApiKey?: string;
  posthogProjectId?: string;
  posthogHost?: string;
  gscSiteUrl?: string;
  gscAccessToken?: string;
  gscServiceAccountJson?: string;
  gscServiceAccountPath?: string;
  wranglerConfigPath?: string;
  fetchImpl?: typeof fetch;
  now?: Date;
}

export interface SyncMetricsUpdateItem {
  id: string;
  title: string;
  url?: string;
  previousReach: number;
  newReach: number;
  sources: string[];
}

export interface SyncMetricsResult {
  dryRun: boolean;
  sourcesChecked: string[];
  sourcesSkipped: Record<string, string>;
  updatedCount: number;
  crossPostsLinked: number;
  updates: SyncMetricsUpdateItem[];
  errors: string[];
}

function isConfiguredSecret(value: string | undefined): boolean {
  if (!value) {
    return false;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 && !trimmed.startsWith("REPLACE_WITH_");
}

function toNonNegativeInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.round(value);
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.round(parsed);
    }
  }
  return undefined;
}

export function extractYouTubeVideoId(
  url?: string,
  externalIds?: Record<string, string>
): string | undefined {
  const fromExternal = externalIds?.youtube?.trim();
  if (fromExternal && /^[A-Za-z0-9_-]{6,20}$/.test(fromExternal)) {
    return fromExternal;
  }
  if (!url) {
    return undefined;
  }
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === "youtu.be" || host === "www.youtu.be") {
      const seg = parsed.pathname.replace(/^\/+|\/+$/g, "").split("/")[0];
      return seg || undefined;
    }
    if (host === "youtube.com" || host === "www.youtube.com" || host === "m.youtube.com") {
      const v = parsed.searchParams.get("v");
      if (v) {
        return v;
      }
      const match = /^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]+)/.exec(parsed.pathname);
      if (match?.[1]) {
        return match[1];
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function normalizeDomainPath(rawUrl: string | undefined, domain: string): string | undefined {
  if (!rawUrl) {
    return undefined;
  }
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const target = domain.toLowerCase();
    if (host !== target && host !== `www.${target}`) {
      return undefined;
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, "").toLowerCase();
    return cleanPath || "/";
  } catch {
    return undefined;
  }
}

function normalizeRawPathname(rawPath: string): string | undefined {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return undefined;
  }
  let pathname = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      pathname = new URL(trimmed).pathname;
    } catch {
      return undefined;
    }
  }
  const withoutQuery = pathname.split(/[?#]/)[0] ?? "";
  if (!withoutQuery.startsWith("/")) {
    return `/${withoutQuery.replace(/\/+$/, "").toLowerCase()}`;
  }
  return withoutQuery.replace(/\/+$/, "").toLowerCase() || "/";
}

function hasRealHistoryFrom(
  activity: ActivityRecord,
  sources: ReadonlySet<string>
): boolean {
  const history = activity.metricsHistory ?? [];
  return history.some((snap) => sources.has(snap.source));
}

export function isPlaceholderSanityReaders(activity: ActivityRecord): boolean {
  return (
    activity.metrics.readers === 250 &&
    (activity.metricsHistory ?? []).length === 0 &&
    !hasRealHistoryFrom(activity, new Set(["cloudflare", "posthog", "manual"]))
  );
}

export function isPlaceholderYouTubeViews(activity: ActivityRecord): boolean {
  return (
    activity.metrics.views === 300 &&
    (activity.metricsHistory ?? []).length === 0 &&
    !hasRealHistoryFrom(activity, new Set(["youtube", "manual"]))
  );
}

function readWranglerOAuthToken(customPath?: string): string | undefined {
  if (customPath === "") {
    return undefined;
  }
  const configPath =
    customPath ?? path.join(os.homedir(), ".config", ".wrangler", "config", "default.toml");
  if (!existsSync(configPath)) {
    return undefined;
  }
  try {
    const content = readFileSync(configPath, "utf8");
    const match = /^\s*oauth_token\s*=\s*["']([^"']+)["']/m.exec(content);
    const token = match?.[1]?.trim();
    return isConfiguredSecret(token) ? token : undefined;
  } catch {
    return undefined;
  }
}

class CloudflareAnalyticsError extends Error {
  readonly isAuthError: boolean;

  constructor(message: string, isAuthError = false) {
    super(message);
    this.name = "CloudflareAnalyticsError";
    this.isAuthError = isAuthError;
  }
}

function isCloudflareAuthzMessage(message?: string, code?: string): boolean {
  if (code && /auth/i.test(code)) {
    return true;
  }
  if (!message) {
    return false;
  }
  return /\b(authz|permission|unauthorized|forbidden|authentication|not authorized|access denied)\b/i.test(
    message
  );
}

function resolveCloudflareTokenCandidates(options: SyncMetricsOptions): string[] {
  const candidates: string[] = [];
  const add = (value: string | undefined): void => {
    if (!isConfiguredSecret(value)) {
      return;
    }
    const trimmed = value!.trim();
    if (!candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  };

  if (isConfiguredSecret(options.cloudflareToken)) {
    add(options.cloudflareToken);
  } else if (isConfiguredSecret(process.env.CLOUDFLARE_ANALYTICS_TOKEN)) {
    add(process.env.CLOUDFLARE_ANALYTICS_TOKEN);
  } else {
    add(process.env.CLOUDFLARE_API_TOKEN);
  }

  add(readWranglerOAuthToken(options.wranglerConfigPath));
  return candidates;
}

async function resolveCloudflareZoneId(
  token: string,
  domain: string,
  configuredZoneId: string | undefined,
  fetchFn: typeof fetch
): Promise<string> {
  if (isConfiguredSecret(configuredZoneId)) {
    return configuredZoneId!.trim();
  }
  const url = `https://api.cloudflare.com/client/v4/zones?name=${encodeURIComponent(domain)}`;
  const response = await fetchFn(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
  });
  if (!response.ok) {
    throw new CloudflareAnalyticsError(
      `Cloudflare zone lookup failed (HTTP ${response.status})`,
      response.status === 401 || response.status === 403
    );
  }
  const payload = (await response.json()) as {
    success?: boolean;
    result?: Array<{ id?: string; name?: string }>;
    errors?: Array<{ message?: string }>;
  };
  const zoneId = payload.result?.[0]?.id;
  if (!zoneId) {
    const errMsg = payload.errors?.map((e) => e.message).filter(Boolean).join("; ");
    throw new Error(
      `Cloudflare zone not found for ${domain}${errMsg ? `: ${errMsg}` : ""}`
    );
  }
  return zoneId;
}

interface CloudflareAdaptiveGroup {
  sum?: { visits?: number };
  count?: number;
  dimensions?: { clientRequestPath?: string };
}

async function fetchCloudflarePathVisits(
  token: string,
  zoneId: string,
  windowDays: number,
  now: Date,
  fetchFn: typeof fetch
): Promise<Map<string, number>> {
  const until = now.toISOString();
  const since = new Date(now.getTime() - windowDays * 86_400_000).toISOString();

  const query = `
    query ZonePathAnalytics($zoneTag: String!, $since: Time!, $until: Time!, $limit: Int!) {
      viewer {
        zones(filter: { zoneTag: $zoneTag }) {
          httpRequestsAdaptiveGroups(
            limit: $limit
            filter: {
              datetime_geq: $since
              datetime_leq: $until
              requestSource: "eyeball"
              edgeResponseStatus: 200
              edgeResponseContentTypeName: "html"
              OR: [
                { clientRequestPath_like: "/post/%" }
                { clientRequestPath_like: "/podcast/%" }
                { clientRequestPath_like: "/course/%" }
              ]
            }
            orderBy: [sum_visits_DESC]
          ) {
            sum {
              visits
            }
            count
            dimensions {
              clientRequestPath
            }
          }
        }
      }
    }
  `;

  const response = await fetchFn("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      query,
      variables: {
        zoneTag: zoneId,
        since,
        until,
        limit: 5000,
      },
    }),
  });

  if (!response.ok) {
    throw new CloudflareAnalyticsError(
      `Cloudflare GraphQL API returned HTTP ${response.status}`,
      response.status === 401 || response.status === 403
    );
  }

  const payload = (await response.json()) as {
    data?: {
      viewer?: {
        zones?: Array<{
          httpRequestsAdaptiveGroups?: CloudflareAdaptiveGroup[] | null;
        }> | null;
      } | null;
    };
    errors?: Array<{ message?: string; extensions?: { code?: string } }>;
  };

  const groups = payload.data?.viewer?.zones?.[0]?.httpRequestsAdaptiveGroups ?? undefined;
  if (payload.errors && payload.errors.length > 0 && (!groups || groups.length === 0)) {
    const messages = payload.errors.map((e) => e.message ?? "GraphQL error").join("; ");
    const isAuthError = payload.errors.some((e) =>
      isCloudflareAuthzMessage(e.message, e.extensions?.code)
    );
    throw new CloudflareAnalyticsError(`Cloudflare GraphQL error: ${messages}`, isAuthError);
  }

  const visitsByPath = new Map<string, number>();
  for (const group of groups ?? []) {
    const rawPath = group.dimensions?.clientRequestPath;
    if (!rawPath) {
      continue;
    }
    const normalized = normalizeRawPathname(rawPath);
    if (!normalized) {
      continue;
    }
    const visits = toNonNegativeInt(group.sum?.visits ?? group.count);
    if (visits === undefined) {
      continue;
    }
    visitsByPath.set(normalized, (visitsByPath.get(normalized) ?? 0) + visits);
  }

  return visitsByPath;
}

interface YouTubeVideoStats {
  views?: number;
  likes?: number;
  comments?: number;
}

async function fetchYouTubeStats(
  videoIds: string[],
  apiKey: string,
  fetchFn: typeof fetch
): Promise<Map<string, YouTubeVideoStats>> {
  const statsMap = new Map<string, YouTubeVideoStats>();
  const uniqueIds = Array.from(new Set(videoIds));

  for (let i = 0; i < uniqueIds.length; i += 50) {
    const chunk = uniqueIds.slice(i, i + 50);
    const url = new URL("https://www.googleapis.com/youtube/v3/videos");
    url.searchParams.set("part", "statistics");
    url.searchParams.set("id", chunk.join(","));
    url.searchParams.set("key", apiKey);

    const response = await fetchFn(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      throw new Error(`YouTube videos.list API returned HTTP ${response.status}`);
    }

    const payload = (await response.json()) as {
      items?: Array<{
        id?: string;
        statistics?: {
          viewCount?: string;
          likeCount?: string;
          commentCount?: string;
        };
      }>;
    };

    for (const item of payload.items ?? []) {
      if (!item.id || !item.statistics) {
        continue;
      }
      statsMap.set(item.id, {
        views: toNonNegativeInt(item.statistics.viewCount),
        likes: toNonNegativeInt(item.statistics.likeCount),
        comments: toNonNegativeInt(item.statistics.commentCount),
      });
    }
  }

  return statsMap;
}

async function fetchPostHogPathReaders(
  apiKey: string,
  projectId: string,
  host: string,
  fetchFn: typeof fetch
): Promise<Map<string, number>> {
  const endpoint = `${host.replace(/\/+$/, "")}/api/projects/${encodeURIComponent(projectId)}/query/`;
  const hogql =
    "SELECT properties.$pathname AS pathname, uniq(distinct_id) AS readers " +
    "FROM events WHERE event = '$pageview' AND properties.$pathname IS NOT NULL " +
    "GROUP BY pathname ORDER BY readers DESC LIMIT 5000";

  const response = await fetchFn(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      query: {
        kind: "HogQLQuery",
        query: hogql,
      },
    }),
  });

  if (!response.ok) {
    throw new Error(`PostHog HogQL query returned HTTP ${response.status}`);
  }

  const payload = (await response.json()) as {
    results?: Array<unknown>;
  };

  const readersByPath = new Map<string, number>();
  for (const row of payload.results ?? []) {
    let rawPath: string | undefined;
    let rawReaders: unknown;

    if (Array.isArray(row)) {
      rawPath = typeof row[0] === "string" ? row[0] : undefined;
      rawReaders = row[1];
    } else if (row && typeof row === "object") {
      const obj = row as { pathname?: unknown; readers?: unknown };
      rawPath = typeof obj.pathname === "string" ? obj.pathname : undefined;
      rawReaders = obj.readers;
    }

    if (!rawPath) {
      continue;
    }
    const normalized = normalizeRawPathname(rawPath);
    const readers = toNonNegativeInt(rawReaders);
    if (!normalized || readers === undefined) {
      continue;
    }
    readersByPath.set(normalized, (readersByPath.get(normalized) ?? 0) + readers);
  }

  return readersByPath;
}

interface GoogleServiceAccount {
  client_email?: string;
  private_key?: string;
  token_uri?: string;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function mintGscServiceAccountToken(
  serviceAccount: GoogleServiceAccount,
  now: Date,
  fetchFn: typeof fetch
): Promise<string> {
  if (!serviceAccount.client_email || !serviceAccount.private_key) {
    throw new Error("Google service account JSON is missing client_email or private_key");
  }

  const tokenUri = serviceAccount.token_uri || "https://oauth2.googleapis.com/token";
  const iat = Math.floor(now.getTime() / 1000);
  const exp = iat + 3600;

  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: "https://www.googleapis.com/auth/webmasters.readonly",
      aud: tokenUri,
      iat,
      exp,
    })
  );

  const unsignedJwt = `${header}.${claimSet}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsignedJwt);
  signer.end();
  const signature = base64UrlEncode(signer.sign(serviceAccount.private_key));
  const assertion = `${unsignedJwt}.${signature}`;

  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
  });

  const response = await fetchFn(tokenUri, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: body.toString(),
  });

  if (!response.ok) {
    throw new Error(`Google OAuth token exchange returned HTTP ${response.status}`);
  }

  const payload = (await response.json()) as { access_token?: string };
  if (!payload.access_token) {
    throw new Error("Google OAuth token response missing access_token");
  }
  return payload.access_token;
}

async function resolveGscAccessToken(
  options: SyncMetricsOptions,
  now: Date,
  fetchFn: typeof fetch
): Promise<string | undefined> {
  const directToken = options.gscAccessToken ?? process.env.GSC_ACCESS_TOKEN;
  if (isConfiguredSecret(directToken)) {
    return directToken!.trim();
  }

  const rawJson = options.gscServiceAccountJson ?? process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  const saPath = options.gscServiceAccountPath ?? process.env.GSC_SERVICE_ACCOUNT_PATH;

  let serviceAccountText: string | undefined;
  if (isConfiguredSecret(rawJson)) {
    serviceAccountText = rawJson!.trim();
  } else if (isConfiguredSecret(saPath) && existsSync(saPath!.trim())) {
    serviceAccountText = readFileSync(saPath!.trim(), "utf8");
  }

  if (!serviceAccountText) {
    return undefined;
  }

  const parsed = JSON.parse(serviceAccountText) as GoogleServiceAccount;
  return mintGscServiceAccountToken(parsed, now, fetchFn);
}

interface GscPageMetrics {
  clicks: number;
  impressions: number;
}

async function fetchGscPageMetrics(
  siteUrl: string,
  accessToken: string,
  now: Date,
  fetchFn: typeof fetch
): Promise<{ byUrl: Map<string, GscPageMetrics>; byPath: Map<string, GscPageMetrics> }> {
  const endDate = now.toISOString().slice(0, 10);
  const startDate = new Date(now.getTime() - 90 * 86_400_000).toISOString().slice(0, 10);
  const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;

  const response = await fetchFn(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      startDate,
      endDate,
      dimensions: ["page"],
      rowLimit: 5000,
    }),
  });

  if (!response.ok) {
    throw new Error(`Google Search Console API returned HTTP ${response.status}`);
  }

  const payload = (await response.json()) as {
    rows?: Array<{
      keys?: string[];
      clicks?: number;
      impressions?: number;
    }>;
  };

  const byUrl = new Map<string, GscPageMetrics>();
  const byPath = new Map<string, GscPageMetrics>();

  for (const row of payload.rows ?? []) {
    const rawPage = row.keys?.[0];
    if (!rawPage) {
      continue;
    }
    const clicks = toNonNegativeInt(row.clicks) ?? 0;
    const impressions = toNonNegativeInt(row.impressions) ?? 0;

    const normalizedUrl = normalizeUrl(rawPage);
    if (normalizedUrl) {
      const prev = byUrl.get(normalizedUrl) ?? { clicks: 0, impressions: 0 };
      byUrl.set(normalizedUrl, {
        clicks: prev.clicks + clicks,
        impressions: prev.impressions + impressions,
      });
    }

    const normalizedPath = normalizeRawPathname(rawPage);
    if (normalizedPath) {
      const prev = byPath.get(normalizedPath) ?? { clicks: 0, impressions: 0 };
      byPath.set(normalizedPath, {
        clicks: prev.clicks + clicks,
        impressions: prev.impressions + impressions,
      });
    }
  }

  return { byUrl, byPath };
}

function normalizeTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function extractSlugFromPath(pathname: string): string | undefined {
  const segments = pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  if (segments.length === 0) {
    return undefined;
  }
  const last = segments[segments.length - 1]!.toLowerCase();
  return last || undefined;
}

function stripMirrorSlugDecorations(slug: string): string[] {
  const candidates = new Set<string>([slug]);
  const withoutPrefix = slug.replace(/^(?:post|podcast|course)-/, "");
  candidates.add(withoutPrefix);
  // DEV.to appends a short alphanumeric suffix like "-3a4b"
  const withoutDevtoSuffix = withoutPrefix.replace(/-[a-z0-9]{4,5}$/, "");
  if (withoutDevtoSuffix.length >= 4) {
    candidates.add(withoutDevtoSuffix);
  }
  return Array.from(candidates);
}

export function extractOriginalCanonicalUrl(
  text: string | undefined,
  domain = DEFAULT_CLOUDFLARE_DOMAIN
): string | undefined {
  if (!text) {
    return undefined;
  }
  const escapedDomain = domain.replace(/\./g, "\\.");
  const explicitPattern = new RegExp(
    `Original:\\s*(https?:\\/\\/(?:www\\.)?${escapedDomain}\\/[^\\s)"'<>]+)`,
    "i"
  );
  const explicitMatch = explicitPattern.exec(text);
  if (explicitMatch?.[1]) {
    return normalizeUrl(explicitMatch[1]);
  }
  const generalPattern = new RegExp(
    `(https?:\\/\\/(?:www\\.)?${escapedDomain}\\/(?:post|podcast|course)\\/[^\\s)"'<>]+)`,
    "i"
  );
  const generalMatch = generalPattern.exec(text);
  if (generalMatch?.[1]) {
    return normalizeUrl(generalMatch[1]);
  }
  return undefined;
}

function isHostMatch(rawUrl: string | undefined, domain: string): boolean {
  if (!rawUrl) {
    return false;
  }
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    const target = domain.toLowerCase();
    return host === target || host === `www.${target}`;
  } catch {
    return false;
  }
}

interface PendingActivityMutation {
  activity: ActivityRecord;
  previousReach: number;
  metrics: ActivityMetrics;
  metricsHistory: MetricsSnapshot[];
  isCrossPost: boolean;
  canonicalParentId?: string;
  sources: Set<string>;
  changed: boolean;
  posthogReadersApplied: boolean;
}

export async function syncMetricsToLedger(
  ledger: ActivityLedger,
  options: SyncMetricsOptions = {}
): Promise<SyncMetricsResult> {
  const requestedSources =
    options.sources && options.sources.length > 0
      ? options.sources
      : [...ALL_METRIC_SYNC_SOURCES];
  const dryRun = options.dryRun === true;
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? new Date();
  const capturedAt = now.toISOString();
  const domain = (
    options.cloudflareDomain ||
    process.env.CLOUDFLARE_DOMAIN ||
    DEFAULT_CLOUDFLARE_DOMAIN
  )
    .trim()
    .toLowerCase();
  const windowDays = Math.max(
    1,
    Math.min(Math.trunc(options.days ?? DEFAULT_CLOUDFLARE_DAYS), MAX_CLOUDFLARE_DAYS)
  );

  const sourcesChecked: string[] = [];
  const sourcesSkipped: Record<string, string> = {};
  const errors: string[] = [];

  const activities = ledger.list();
  const states = new Map<string, PendingActivityMutation>();
  for (const activity of activities) {
    states.set(activity.id, {
      activity,
      previousReach: getActivityReach(activity),
      metrics: { ...activity.metrics },
      metricsHistory: [...(activity.metricsHistory ?? [])],
      isCrossPost: Boolean(activity.isCrossPost),
      canonicalParentId: activity.canonicalParentId,
      sources: new Set<string>(),
      changed: false,
      posthogReadersApplied: false,
    });
  }

  // 1. YouTube videos.list?part=statistics
  if (requestedSources.includes("youtube")) {
    const apiKey = options.youtubeApiKey ?? process.env.YOUTUBE_API_KEY;
    if (!isConfiguredSecret(apiKey)) {
      sourcesSkipped.youtube = "YOUTUBE_API_KEY not configured";
    } else {
      sourcesChecked.push("youtube");
      try {
        const videoMap = new Map<string, PendingActivityMutation[]>();
        for (const state of states.values()) {
          const videoId = extractYouTubeVideoId(
            state.activity.url ?? state.activity.canonicalUrl,
            state.activity.externalIds
          );
          if (!videoId) {
            continue;
          }
          const list = videoMap.get(videoId) ?? [];
          list.push(state);
          videoMap.set(videoId, list);
        }

        if (videoMap.size > 0) {
          const statsByVideo = await fetchYouTubeStats(
            Array.from(videoMap.keys()),
            apiKey!.trim(),
            fetchFn
          );

          for (const [videoId, matchedStates] of videoMap.entries()) {
            const stats = statsByVideo.get(videoId);
            if (!stats) {
              continue;
            }
            for (const state of matchedStates) {
              if (stats.views !== undefined) {
                const effectivePriorViews = isPlaceholderYouTubeViews(state.activity)
                  ? 0
                  : (state.metrics.views ?? 0);
                state.metrics.views = Math.max(effectivePriorViews, stats.views);
              }
              if (stats.likes !== undefined) {
                state.metrics.likes = stats.likes;
              }
              if (stats.comments !== undefined) {
                state.metrics.comments = stats.comments;
              }
              const hasWebSnapshot = hasRealHistoryFrom(
                state.activity,
                new Set(["cloudflare", "posthog"])
              );
              if (state.metrics.readers === 300 && !hasWebSnapshot) {
                delete state.metrics.readers;
              }
              state.metricsHistory.push({
                capturedAt,
                source: "youtube",
                views: stats.views,
              });
              state.sources.add("youtube");
              state.changed = true;
            }
          }
        }
      } catch (error) {
        errors.push(`youtube: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  // 2. PostHog HogQL (optional; takes priority over Cloudflare for lifetime unique readers)
  if (requestedSources.includes("posthog")) {
    const apiKey = options.posthogApiKey ?? process.env.POSTHOG_PERSONAL_API_KEY;
    const projectId = options.posthogProjectId ?? process.env.POSTHOG_PROJECT_ID;
    const host = options.posthogHost ?? process.env.POSTHOG_HOST ?? DEFAULT_POSTHOG_HOST;

    if (!isConfiguredSecret(apiKey) || !isConfiguredSecret(projectId)) {
      sourcesSkipped.posthog = "POSTHOG_PERSONAL_API_KEY or POSTHOG_PROJECT_ID not configured";
    } else {
      sourcesChecked.push("posthog");
      try {
        const readersByPath = await fetchPostHogPathReaders(
          apiKey!.trim(),
          projectId!.trim(),
          host,
          fetchFn
        );

        for (const state of states.values()) {
          const pathname = normalizeDomainPath(
            state.activity.url ?? state.activity.canonicalUrl,
            domain
          );
          if (!pathname) {
            continue;
          }
          const readers = readersByPath.get(pathname);
          if (readers === undefined) {
            continue;
          }
          const effectivePriorReaders = isPlaceholderSanityReaders(state.activity)
            ? 0
            : (state.metrics.readers ?? 0);
          state.metrics.readers = Math.max(effectivePriorReaders, readers);
          state.posthogReadersApplied = true;
          state.metricsHistory.push({
            capturedAt,
            source: "posthog",
            readers,
          });
          state.sources.add("posthog");
          state.changed = true;
        }
      } catch (error) {
        errors.push(`posthog: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  // 3. Cloudflare Zone GraphQL Analytics
  if (requestedSources.includes("cloudflare")) {
    const cfTokens = resolveCloudflareTokenCandidates(options);
    if (cfTokens.length === 0) {
      sourcesSkipped.cloudflare =
        "CLOUDFLARE_ANALYTICS_TOKEN, CLOUDFLARE_API_TOKEN, or Wrangler OAuth token not configured";
    } else {
      sourcesChecked.push("cloudflare");
      try {
        const configuredZoneId = options.cloudflareZoneId ?? process.env.CLOUDFLARE_ZONE_ID;
        let resolvedZoneId: string | undefined = isConfiguredSecret(configuredZoneId)
          ? configuredZoneId!.trim()
          : undefined;
        let visitsByPath: Map<string, number> | undefined;
        let lastError: unknown;

        for (let i = 0; i < cfTokens.length; i += 1) {
          const cfToken = cfTokens[i]!;
          const hasFallback = i + 1 < cfTokens.length;
          try {
            if (!resolvedZoneId) {
              resolvedZoneId = await resolveCloudflareZoneId(
                cfToken,
                domain,
                undefined,
                fetchFn
              );
            }
            visitsByPath = await fetchCloudflarePathVisits(
              cfToken,
              resolvedZoneId,
              windowDays,
              now,
              fetchFn
            );
            lastError = undefined;
            break;
          } catch (error) {
            lastError = error;
            const isAuthRetryable =
              error instanceof CloudflareAnalyticsError && error.isAuthError;
            if (!isAuthRetryable || !hasFallback) {
              throw error;
            }
          }
        }

        if (lastError) {
          throw lastError;
        }
        if (!visitsByPath) {
          throw new Error("Cloudflare analytics returned no visit data");
        }

        for (const state of states.values()) {
          const pathname = normalizeDomainPath(
            state.activity.url ?? state.activity.canonicalUrl,
            domain
          );
          if (!pathname) {
            continue;
          }
          const visits = visitsByPath.get(pathname);
          if (visits === undefined) {
            continue;
          }

          if (!state.posthogReadersApplied) {
            const effectivePriorReaders = isPlaceholderSanityReaders(state.activity)
              ? 0
              : (state.metrics.readers ?? 0);
            state.metrics.readers = Math.max(effectivePriorReaders, visits);
          }

          state.metricsHistory.push({
            capturedAt,
            source: "cloudflare",
            readers: visits,
            windowDays,
          });
          state.sources.add("cloudflare");
          state.changed = true;
        }
      } catch (error) {
        errors.push(`cloudflare: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  // 4. Google Search Console (optional)
  if (requestedSources.includes("gsc")) {
    const siteUrl = (options.gscSiteUrl ?? process.env.GSC_SITE_URL ?? "").trim();
    if (!siteUrl) {
      sourcesSkipped.gsc = "GSC_SITE_URL not configured";
    } else {
      try {
        const gscToken = await resolveGscAccessToken(options, now, fetchFn);
        if (!gscToken) {
          sourcesSkipped.gsc =
            "GSC_ACCESS_TOKEN or Google service account credentials not configured";
        } else {
          sourcesChecked.push("gsc");
          const { byUrl, byPath } = await fetchGscPageMetrics(
            siteUrl,
            gscToken,
            now,
            fetchFn
          );

          for (const state of states.values()) {
            const canonical = state.activity.canonicalUrl ??
              (state.activity.url ? normalizeUrl(state.activity.url) : undefined);
            const pathname = normalizeDomainPath(
              state.activity.url ?? state.activity.canonicalUrl,
              domain
            );

            const match =
              (canonical ? byUrl.get(canonical) : undefined) ??
              (pathname ? byPath.get(pathname) : undefined);

            if (!match) {
              continue;
            }

            state.metrics.searchClicks = Math.max(
              state.metrics.searchClicks ?? 0,
              match.clicks
            );
            state.metrics.searchImpressions = Math.max(
              state.metrics.searchImpressions ?? 0,
              match.impressions
            );
            state.metricsHistory.push({
              capturedAt,
              source: "gsc",
              searchClicks: match.clicks,
              searchImpressions: match.impressions,
              windowDays: 90,
            });
            state.sources.add("gsc");
            state.changed = true;
          }
        }
      } catch (error) {
        if (!sourcesChecked.includes("gsc")) {
          sourcesChecked.push("gsc");
        }
        errors.push(`gsc: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  // 5. Cross-post Rollup (DEV.to & Hashnode -> canonical codingcat.dev parent)
  let crossPostsLinked = 0;
  if (requestedSources.includes("crosspost")) {
    sourcesChecked.push("crosspost");

    const parentsByUrl = new Map<string, PendingActivityMutation>();
    const parentsBySlug = new Map<string, PendingActivityMutation>();
    const parentsByTitle = new Map<string, PendingActivityMutation>();

    for (const state of states.values()) {
      const act = state.activity;
      const isMirrorSource = act.source === "devto" || act.source === "hashnode";
      if (isMirrorSource || state.isCrossPost) {
        continue;
      }
      if (!isHostMatch(act.url ?? act.canonicalUrl, domain)) {
        continue;
      }

      const canonical = act.canonicalUrl ?? (act.url ? normalizeUrl(act.url) : undefined);
      if (canonical && !parentsByUrl.has(canonical)) {
        parentsByUrl.set(canonical, state);
      }

      const pathname = normalizeDomainPath(act.url ?? act.canonicalUrl, domain);
      const slug = pathname ? extractSlugFromPath(pathname) : undefined;
      if (slug && !parentsBySlug.has(slug)) {
        parentsBySlug.set(slug, state);
      }

      const titleKey = normalizeTitleKey(act.title);
      if (titleKey && !parentsByTitle.has(titleKey)) {
        parentsByTitle.set(titleKey, state);
      }
    }

    const rolledViewsByParent = new Map<string, number>();

    for (const state of states.values()) {
      const act = state.activity;
      const isMirrorCandidate =
        act.source === "devto" ||
        act.source === "hashnode" ||
        state.isCrossPost ||
        Boolean(state.canonicalParentId);

      if (!isMirrorCandidate) {
        continue;
      }

      let parent: PendingActivityMutation | undefined;

      // Priority 1: existing canonicalParentId
      if (state.canonicalParentId && states.has(state.canonicalParentId)) {
        const candidate = states.get(state.canonicalParentId)!;
        if (candidate.activity.id !== act.id) {
          parent = candidate;
        }
      }

      // Priority 2: explicit "Original: https://codingcat.dev/..." in description or additionalLinks
      const extractedOriginal =
        extractOriginalCanonicalUrl(act.description, domain) ??
        extractOriginalCanonicalUrl(act.additionalLinks, domain);
      if (!parent && extractedOriginal) {
        parent = parentsByUrl.get(extractedOriginal);
        if (!parent) {
          const origPath = normalizeDomainPath(extractedOriginal, domain);
          const origSlug = origPath ? extractSlugFromPath(origPath) : undefined;
          if (origSlug) {
            parent = parentsBySlug.get(origSlug);
          }
        }
      }

      // Priority 3: mirror URL or canonicalUrl directly matches a codingcat.dev parent
      if (!parent) {
        const mirrorCanonical = act.canonicalUrl ?? (act.url ? normalizeUrl(act.url) : undefined);
        if (mirrorCanonical) {
          const candidate = parentsByUrl.get(mirrorCanonical);
          if (candidate && candidate.activity.id !== act.id) {
            parent = candidate;
          }
        }
      }

      // Priority 4: slug match (stripping Hashnode post-/podcast- prefixes and DEV.to suffix)
      if (!parent && act.url) {
        const rawPath = normalizeRawPathname(act.url);
        const mirrorSlug = rawPath ? extractSlugFromPath(rawPath) : undefined;
        if (mirrorSlug) {
          for (const candidateSlug of stripMirrorSlugDecorations(mirrorSlug)) {
            const candidate = parentsBySlug.get(candidateSlug);
            if (candidate && candidate.activity.id !== act.id) {
              parent = candidate;
              break;
            }
          }
        }
      }

      // Priority 5: normalized title match
      if (!parent) {
        const titleKey = normalizeTitleKey(act.title);
        if (titleKey) {
          const candidate = parentsByTitle.get(titleKey);
          if (candidate && candidate.activity.id !== act.id) {
            parent = candidate;
          }
        }
      }

      if (parent) {
        const mirrorViews = (state.metrics.views ?? 0) + (state.metrics.readers ?? 0);
        rolledViewsByParent.set(
          parent.activity.id,
          (rolledViewsByParent.get(parent.activity.id) ?? 0) + mirrorViews
        );

        const metadataChanged =
          !state.isCrossPost || state.canonicalParentId !== parent.activity.id;
        state.isCrossPost = true;
        state.canonicalParentId = parent.activity.id;
        crossPostsLinked += 1;

        if (metadataChanged) {
          state.sources.add("crosspost");
          state.changed = true;
        }
      } else if (extractedOriginal && !state.isCrossPost) {
        state.isCrossPost = true;
        state.sources.add("crosspost");
        state.changed = true;
      }
    }

    for (const [parentId, rolledViews] of rolledViewsByParent.entries()) {
      const parentState = states.get(parentId);
      if (!parentState) {
        continue;
      }
      const nextCrossPostViews = Math.max(
        parentState.metrics.crossPostViews ?? 0,
        rolledViews
      );
      if (nextCrossPostViews !== (parentState.metrics.crossPostViews ?? 0)) {
        parentState.metrics.crossPostViews = nextCrossPostViews;
        parentState.sources.add("crosspost");
        parentState.changed = true;
      }
    }
  }

  // Persist changes and assemble result
  const updates: SyncMetricsUpdateItem[] = [];
  for (const state of states.values()) {
    if (!state.changed) {
      continue;
    }

    const updatedCandidate: ActivityRecord = {
      ...state.activity,
      metrics: state.metrics,
      metricsHistory: state.metricsHistory,
      isCrossPost: state.isCrossPost,
      canonicalParentId: state.canonicalParentId,
    };
    const newReach = getActivityReach(updatedCandidate);

    if (!dryRun) {
      const metricsPatch: ActivityMetrics = { ...state.metrics };
      if (
        state.activity.metrics.readers !== undefined &&
        state.metrics.readers === undefined
      ) {
        metricsPatch.readers = undefined;
      }
      ledger.update(state.activity.id, {
        metrics: metricsPatch,
        metricsHistory: state.metricsHistory,
        isCrossPost: state.isCrossPost,
        canonicalParentId: state.canonicalParentId,
      });
    }

    updates.push({
      id: state.activity.id,
      title: state.activity.title,
      url: state.activity.url,
      previousReach: state.previousReach,
      newReach,
      sources: Array.from(state.sources),
    });
  }

  return {
    dryRun,
    sourcesChecked,
    sourcesSkipped,
    updatedCount: updates.length,
    crossPostsLinked,
    updates,
    errors,
  };
}
