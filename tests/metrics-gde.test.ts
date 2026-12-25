import crypto from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADVOCU_DRAFTS_URL,
  ActivityLedger,
  LedgerFileSchema,
  advocuAdapter,
  buildAdvocuPayload,
  computeActivityAgeDays,
  discoverActivities,
  getActivityReach,
  patchEligibleAdvocuMetrics,
  resolveDiscoveredPrograms,
  syncMetricsToLedger,
  syncSourcesToLedger,
  type ActivityRecord,
} from "../src/index.js";

function mockJsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function makeActivity(overrides: Partial<ActivityRecord> = {}): ActivityRecord {
  const now = "2026-12-01T12:00:00.000Z";
  return {
    id: overrides.id ?? "act-gde-1",
    programs: overrides.programs ?? ["gde"],
    activityType: overrides.activityType ?? "content-creation",
    contentType: overrides.contentType ?? "Articles",
    title: overrides.title ?? "Building Firebase Genkit Agents on CodingCat.dev",
    description:
      overrides.description ??
      "Walkthrough teaching developers how to build production Gemini and Firebase Genkit agents with real metrics.",
    url: overrides.url ?? "https://codingcat.dev/post/firebase-genkit-agents",
    canonicalUrl:
      overrides.canonicalUrl ?? "https://codingcat.dev/post/firebase-genkit-agents",
    activityDate: overrides.activityDate ?? "2026-11-15",
    tags: overrides.tags ?? ["Firebase", "AI - Gemini"],
    metrics: overrides.metrics ?? { readers: 240 },
    metricsHistory: overrides.metricsHistory ?? [],
    isCrossPost: overrides.isCrossPost ?? false,
    source: overrides.source ?? "sanity",
    status: overrides.status ?? "logged",
    private: overrides.private ?? false,
    externalIds: overrides.externalIds ?? {},
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
    ...overrides,
  };
}

describe("v0.2.0 schema backward compatibility", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "codingcat-devrel-v1-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("parses v1 ledger files missing v0.2.0 optional fields without errors", () => {
    const ledgerPath = path.join(tmpDir, "v1-ledger.json");
    writeFileSync(
      ledgerPath,
      JSON.stringify({
        version: 1,
        updatedAt: "2026-10-17T06:38:04.279Z",
        activities: [
          {
            id: "legacy-v1-record",
            programs: ["gde"],
            activityType: "content-creation",
            contentType: "Articles",
            title: "Legacy V1 Firebase Article",
            description: "Published before v0.2.0 schema fields existed.",
            url: "https://codingcat.dev/post/legacy-v1-firebase",
            canonicalUrl: "https://codingcat.dev/post/legacy-v1-firebase",
            activityDate: "2026-10-14",
            tags: ["Firebase"],
            metrics: { readers: 250 },
            source: "d1-migration",
            status: "submitted",
            private: false,
            externalIds: { d1Id: "legacy-v1-record" },
            createdAt: "2026-10-17T06:38:04.279Z",
            updatedAt: "2026-10-17T06:38:04.279Z",
          },
        ],
      }),
      "utf8"
    );

    const ledger = new ActivityLedger(ledgerPath);
    const loaded = ledger.load();
    expect(loaded.activities).toHaveLength(1);
    expect(loaded.activities[0]?.metricsHistory).toEqual([]);
    expect(loaded.activities[0]?.isCrossPost).toBe(false);
    expect(loaded.activities[0]?.canonicalParentId).toBeUndefined();
    expect(loaded.activities[0]?.lastAdvocuReportedReach).toBeUndefined();
  });

  it("parses existing local ~/.codingcat-devrel/ledger.json if present (read-only)", () => {
    const liveLedgerPath = path.join(os.homedir(), ".codingcat-devrel", "ledger.json");
    if (!existsSync(liveLedgerPath)) {
      return;
    }
    const raw = JSON.parse(readFileSync(liveLedgerPath, "utf8")) as unknown;
    const parsed = LedgerFileSchema.parse(raw);
    expect(parsed.version).toBe(1);
    expect(parsed.activities.length).toBeGreaterThan(0);
  });
});

describe("syncMetricsToLedger analytics engine", () => {
  let tmpDir: string;
  let ledgerPath: string;
  const fixedNow = new Date("2026-12-25T12:00:00.000Z");

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "codingcat-devrel-metrics-"));
    ledgerPath = path.join(tmpDir, "ledger.json");
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("syncs YouTube videos.list statistics in 50-item chunks and replaces placeholder 300 views", async () => {
    const ledger = new ActivityLedger(ledgerPath);

    // Add 52 videos to verify chunking into 50 + 2
    for (let i = 1; i <= 52; i++) {
      const vid = `vid_${String(i).padStart(4, "0")}ab`;
      ledger.add({
        id: `yt-${i}`,
        programs: ["gde"],
        activityType: "content-creation",
        contentType: "Videos",
        title: `YouTube Video ${i}`,
        url: i === 1 ? `https://youtu.be/${vid}` : `https://www.youtube.com/watch?v=${vid}`,
        activityDate: "2026-11-01",
        metrics: i === 1 ? { views: 300 } : {},
        source: "youtube",
      });
    }

    const requestedChunks: number[] = [];
    const mockFetch = vi.fn(async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("googleapis.com/youtube/v3/videos")) {
        const parsed = new URL(url);
        expect(parsed.searchParams.get("part")).toBe("statistics");
        const ids = (parsed.searchParams.get("id") ?? "").split(",").filter(Boolean);
        requestedChunks.push(ids.length);
        return mockJsonResponse({
          items: ids.map((id) => ({
            id,
            statistics:
              id === "vid_0001ab"
                ? { viewCount: "142", likeCount: "19", commentCount: "4" }
                : { viewCount: "1200", likeCount: "88", commentCount: "12" },
          })),
        });
      }
      return mockJsonResponse({ error: "unexpected" }, 404);
    });

    const result = await syncMetricsToLedger(ledger, {
      sources: ["youtube"],
      youtubeApiKey: "test-yt-key",
      fetchImpl: mockFetch as unknown as typeof fetch,
      now: fixedNow,
    });

    expect(result.errors).toEqual([]);
    expect(result.sourcesChecked).toEqual(["youtube"]);
    expect(requestedChunks).toEqual([50, 2]);
    expect(result.updatedCount).toBe(52);

    // Video 1 had placeholder 300 views and empty metricsHistory; real count 142 replaces it cleanly!
    const v1 = ledger.getById("yt-1")!;
    expect(v1.metrics.views).toBe(142);
    expect(v1.metrics.likes).toBe(19);
    expect(v1.metrics.comments).toBe(4);
    expect(v1.metricsHistory).toHaveLength(1);
    expect(v1.metricsHistory[0]).toEqual({
      capturedAt: fixedNow.toISOString(),
      source: "youtube",
      views: 142,
    });

    const v52 = ledger.getById("yt-52")!;
    expect(v52.metrics.views).toBe(1200);
    expect(v52.metrics.likes).toBe(88);
    expect(v52.metrics.comments).toBe(12);
  });

  it("strips legacy D1 readers: 300 placeholder on YouTube videos even when prior youtube snapshot exists, while preserving web snapshots", async () => {
    const ledger = new ActivityLedger(ledgerPath);

    ledger.add({
      id: "yt-legacy-d1",
      programs: ["gde"],
      activityType: "content-creation",
      contentType: "Videos",
      title: "Google Killed Gemini Hydrogen After 5 Weeks (Helium)",
      url: "https://www.youtube.com/watch?v=ULgcyo2N0lc",
      activityDate: "2026-12-19",
      metrics: { readers: 300, views: 525, likes: 2, comments: 0 },
      metricsHistory: [
        {
          capturedAt: "2026-12-25T00:10:50.611Z",
          source: "youtube",
          views: 525,
        },
      ],
      source: "d1-migration",
      externalIds: { youtube: "ULgcyo2N0lc" },
    });

    ledger.add({
      id: "yt-with-web-history",
      programs: ["gde"],
      activityType: "content-creation",
      contentType: "Videos",
      title: "Video With Verified Cloudflare Web Snapshot",
      url: "https://www.youtube.com/watch?v=U0stIUmgGoo",
      activityDate: "2026-12-19",
      metrics: { readers: 300, views: 275 },
      metricsHistory: [
        {
          capturedAt: "2026-12-24T00:00:00.000Z",
          source: "cloudflare",
          readers: 300,
          windowDays: 28,
        },
      ],
      source: "d1-migration",
      externalIds: { youtube: "U0stIUmgGoo" },
    });

    const mockFetch = vi.fn(async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("googleapis.com/youtube/v3/videos")) {
        return mockJsonResponse({
          items: [
            {
              id: "ULgcyo2N0lc",
              statistics: { viewCount: "525", likeCount: "2", commentCount: "0" },
            },
            {
              id: "U0stIUmgGoo",
              statistics: { viewCount: "275", likeCount: "3", commentCount: "0" },
            },
          ],
        });
      }
      return mockJsonResponse({ error: "unexpected" }, 404);
    });

    const result = await syncMetricsToLedger(ledger, {
      sources: ["youtube"],
      youtubeApiKey: "test-yt-key",
      fetchImpl: mockFetch as unknown as typeof fetch,
      now: fixedNow,
    });

    expect(result.errors).toEqual([]);
    const cleaned = ledger.getById("yt-legacy-d1")!;
    expect(cleaned.metrics.readers).toBeUndefined();
    expect("readers" in cleaned.metrics).toBe(false);
    expect(cleaned.metrics.views).toBe(525);
    expect(getActivityReach(cleaned)).toBe(525);

    const preserved = ledger.getById("yt-with-web-history")!;
    expect(preserved.metrics.readers).toBe(300);
    expect(preserved.metrics.views).toBe(275);
    expect(getActivityReach(preserved)).toBe(575);
  });

  it("falls back to Wrangler OAuth when primary Cloudflare token returns GraphQL authz error or HTTP 403", async () => {
    const ledger = new ActivityLedger(ledgerPath);
    const wranglerToml = path.join(tmpDir, "wrangler-fallback.toml");
    writeFileSync(wranglerToml, 'oauth_token = "wrangler-oauth-analytics-token"\n', "utf8");

    ledger.add({
      id: "cf-fallback-post",
      programs: ["gde"],
      activityType: "content-creation",
      contentType: "Articles",
      title: "Gemini Decision 2 in Production",
      url: "https://codingcat.dev/post/gemini-decision-2",
      activityDate: "2026-12-17",
      metrics: { readers: 250 },
      source: "sanity",
    });

    const graphqlAuthHeaders: string[] = [];
    let zoneLookups = 0;

    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      const auth = new Headers(init?.headers).get("authorization") ?? "";

      if (url.includes("/client/v4/zones?name=codingcat.dev")) {
        zoneLookups += 1;
        return mockJsonResponse({
          success: true,
          result: [{ id: "zone-fallback-1", name: "codingcat.dev" }],
        });
      }

      if (url === "https://api.cloudflare.com/client/v4/graphql") {
        graphqlAuthHeaders.push(auth);
        if (auth === "Bearer low-scope-cf-token") {
          return mockJsonResponse({
            data: { viewer: { zones: [{ httpRequestsAdaptiveGroups: null }] } },
            errors: [
              {
                message:
                  "Actor 'com.cloudflare.api.token.test' does not have permission 'com.cloudflare.api.account.zone.analytics.read'",
                extensions: { code: "authz" },
              },
            ],
          });
        }
        if (auth === "Bearer wrangler-oauth-analytics-token") {
          return mockJsonResponse({
            data: {
              viewer: {
                zones: [
                  {
                    httpRequestsAdaptiveGroups: [
                      {
                        sum: { visits: 412 },
                        dimensions: { clientRequestPath: "/post/gemini-decision-2" },
                      },
                    ],
                  },
                ],
              },
            },
          });
        }
      }

      return mockJsonResponse({ error: "unexpected" }, 404);
    });

    const result = await syncMetricsToLedger(ledger, {
      sources: ["cloudflare"],
      cloudflareToken: "low-scope-cf-token",
      wranglerConfigPath: wranglerToml,
      fetchImpl: mockFetch as unknown as typeof fetch,
      now: fixedNow,
    });

    expect(result.errors).toEqual([]);
    expect(zoneLookups).toBe(1);
    expect(graphqlAuthHeaders).toEqual([
      "Bearer low-scope-cf-token",
      "Bearer wrangler-oauth-analytics-token",
    ]);

    const updated = ledger.getById("cf-fallback-post")!;
    expect(updated.metrics.readers).toBe(412);
    expect(getActivityReach(updated)).toBe(412);

    // Also verify HTTP 403 fallback path
    const ledger403 = new ActivityLedger(path.join(tmpDir, "ledger-403.json"));
    ledger403.add({
      id: "cf-403-post",
      programs: ["gde"],
      activityType: "content-creation",
      contentType: "Articles",
      title: "Cloudflare HTTP 403 Fallback Test",
      url: "https://codingcat.dev/post/cf-403-fallback",
      activityDate: "2026-12-10",
      metrics: { readers: 250 },
      source: "sanity",
    });

    const mockFetch403 = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      const auth = new Headers(init?.headers).get("authorization") ?? "";
      if (url === "https://api.cloudflare.com/client/v4/graphql") {
        if (auth === "Bearer low-scope-cf-token") {
          return mockJsonResponse({ error: "forbidden" }, 403);
        }
        return mockJsonResponse({
          data: {
            viewer: {
              zones: [
                {
                  httpRequestsAdaptiveGroups: [
                    {
                      sum: { visits: 189 },
                      dimensions: { clientRequestPath: "/post/cf-403-fallback" },
                    },
                  ],
                },
              ],
            },
          },
        });
      }
      return mockJsonResponse({ error: "unexpected" }, 404);
    });

    const res403 = await syncMetricsToLedger(ledger403, {
      sources: ["cloudflare"],
      cloudflareToken: "low-scope-cf-token",
      cloudflareZoneId: "zone-403",
      wranglerConfigPath: wranglerToml,
      fetchImpl: mockFetch403 as unknown as typeof fetch,
      now: fixedNow,
    });
    expect(res403.errors).toEqual([]);
    expect(ledger403.getById("cf-403-post")?.metrics.readers).toBe(189);
  });

  it("syncs Cloudflare GraphQL analytics with Wrangler OAuth fallback, 29-day clamp, placeholder replacement, and non-shrinking totals", async () => {
    const ledger = new ActivityLedger(ledgerPath);
    const wranglerToml = path.join(tmpDir, "default.toml");
    writeFileSync(wranglerToml, 'oauth_token = "wrangler-test-oauth-token"\n', "utf8");

    ledger.add({
      id: "cf-placeholder",
      programs: ["gde"],
      activityType: "content-creation",
      contentType: "Articles",
      title: "Firebase Genkit Guide",
      url: "https://codingcat.dev/post/firebase-genkit-guide",
      activityDate: "2026-11-01",
      metrics: { readers: 250 },
      source: "sanity",
    });

    ledger.add({
      id: "cf-established",
      programs: ["gde"],
      activityType: "content-creation",
      contentType: "Podcasts",
      title: "Established Real History Episode",
      url: "https://codingcat.dev/podcast/established-ep",
      activityDate: "2026-09-01",
      metrics: { readers: 850 },
      metricsHistory: [
        {
          capturedAt: "2026-11-01T00:00:00.000Z",
          source: "cloudflare",
          readers: 850,
          windowDays: 28,
        },
      ],
      source: "sanity",
    });

    let capturedGraphqlBody: Record<string, unknown> | undefined;
    let sawZoneLookup = false;

    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe("Bearer wrangler-test-oauth-token");

      if (url.includes("/client/v4/zones?name=codingcat.dev")) {
        sawZoneLookup = true;
        return mockJsonResponse({
          success: true,
          result: [{ id: "zone-abc-123", name: "codingcat.dev" }],
        });
      }

      if (url === "https://api.cloudflare.com/client/v4/graphql") {
        capturedGraphqlBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return mockJsonResponse({
          data: {
            viewer: {
              zones: [
                {
                  httpRequestsAdaptiveGroups: [
                    {
                      sum: { visits: 142 },
                      dimensions: { clientRequestPath: "/post/firebase-genkit-guide/" },
                    },
                    {
                      sum: { visits: 320 },
                      dimensions: { clientRequestPath: "/podcast/established-ep" },
                    },
                  ],
                },
              ],
            },
          },
        });
      }

      return mockJsonResponse({ error: "unexpected" }, 404);
    });

    const result = await syncMetricsToLedger(ledger, {
      sources: ["cloudflare"],
      days: 60, // Should be clamped to 29
      wranglerConfigPath: wranglerToml,
      fetchImpl: mockFetch as unknown as typeof fetch,
      now: fixedNow,
    });

    expect(result.errors).toEqual([]);
    expect(result.sourcesChecked).toEqual(["cloudflare"]);
    expect(sawZoneLookup).toBe(true);
    expect(String(capturedGraphqlBody?.query)).toContain("httpRequestsAdaptiveGroups");
    expect(String(capturedGraphqlBody?.query)).toContain('requestSource: "eyeball"');
    expect(String(capturedGraphqlBody?.query)).toContain('edgeResponseContentTypeName: "html"');

    // Verify 29-day clamp on datetime_geq
    const vars = capturedGraphqlBody?.variables as { since: string; until: string };
    const diffDays = Math.round(
      (Date.parse(vars.until) - Date.parse(vars.since)) / 86_400_000
    );
    expect(diffDays).toBe(29);

    // Placeholder 250 replaced with real 142
    const placeholderRec = ledger.getById("cf-placeholder")!;
    expect(placeholderRec.metrics.readers).toBe(142);
    expect(placeholderRec.metricsHistory[0]).toEqual({
      capturedAt: fixedNow.toISOString(),
      source: "cloudflare",
      readers: 142,
      windowDays: 29,
    });

    // Established real total 850 never shrinks when 29-day rolling visits is 320
    const establishedRec = ledger.getById("cf-established")!;
    expect(establishedRec.metrics.readers).toBe(850);
    expect(establishedRec.metricsHistory).toHaveLength(2);
    expect(establishedRec.metricsHistory[1]?.readers).toBe(320);
  });

  it("prioritizes PostHog HogQL lifetime unique readers over Cloudflare and replaces placeholder 250", async () => {
    const ledger = new ActivityLedger(ledgerPath);
    ledger.add({
      id: "ph-post",
      programs: ["gde"],
      activityType: "content-creation",
      contentType: "Articles",
      title: "Chrome WebMCP Tutorial",
      url: "https://codingcat.dev/post/chrome-webmcp-tutorial",
      activityDate: "2026-11-10",
      metrics: { readers: 250 },
      source: "sanity",
    });

    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://us.posthog.com/api/projects/9911/query/") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          query?: { kind?: string; query?: string };
        };
        expect(body.query?.kind).toBe("HogQLQuery");
        expect(body.query?.query).toContain("uniq(distinct_id)");
        return mockJsonResponse({
          results: [["/post/chrome-webmcp-tutorial", 185]],
        });
      }
      if (url === "https://api.cloudflare.com/client/v4/graphql") {
        return mockJsonResponse({
          data: {
            viewer: {
              zones: [
                {
                  httpRequestsAdaptiveGroups: [
                    {
                      sum: { visits: 410 },
                      dimensions: { clientRequestPath: "/post/chrome-webmcp-tutorial" },
                    },
                  ],
                },
              ],
            },
          },
        });
      }
      return mockJsonResponse({ error: "unexpected" }, 404);
    });

    const result = await syncMetricsToLedger(ledger, {
      sources: ["posthog", "cloudflare"],
      posthogApiKey: "phx_test_key",
      posthogProjectId: "9911",
      cloudflareToken: "cf-test-token",
      cloudflareZoneId: "zone-999",
      fetchImpl: mockFetch as unknown as typeof fetch,
      now: fixedNow,
    });

    expect(result.errors).toEqual([]);
    expect(result.sourcesChecked).toEqual(["posthog", "cloudflare"]);

    const updated = ledger.getById("ph-post")!;
    // PostHog unique readers (185) takes priority over Cloudflare (410) and replaces placeholder 250
    expect(updated.metrics.readers).toBe(185);
    expect(updated.metricsHistory.map((s) => s.source)).toEqual(["posthog", "cloudflare"]);
  });

  it("syncs Google Search Console searchAnalytics/query with RS256 service account JWT exchange", async () => {
    const ledger = new ActivityLedger(ledgerPath);
    ledger.add({
      id: "gsc-post",
      programs: ["gde"],
      activityType: "content-creation",
      contentType: "Articles",
      title: "Firebase App Hosting Guide",
      url: "https://codingcat.dev/post/firebase-app-hosting",
      activityDate: "2026-10-15",
      metrics: { readers: 120 },
      source: "sanity",
    });

    const { privateKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });

    const saJson = JSON.stringify({
      client_email: "gsc-reader@codingcat-test.iam.gserviceaccount.com",
      private_key: privateKey,
      token_uri: "https://oauth2.googleapis.com/token",
    });

    let sawOAuthExchange = false;
    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://oauth2.googleapis.com/token") {
        sawOAuthExchange = true;
        const body = String(init?.body ?? "");
        expect(body).toContain("grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer");
        expect(body).toContain("assertion=");
        return mockJsonResponse({ access_token: "minted-gsc-access-token" });
      }
      if (url.includes("/webmasters/v3/sites/") && url.endsWith("/searchAnalytics/query")) {
        const headers = new Headers(init?.headers);
        expect(headers.get("authorization")).toBe("Bearer minted-gsc-access-token");
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          dimensions?: string[];
          startDate?: string;
          endDate?: string;
        };
        expect(body.dimensions).toEqual(["page"]);
        expect(body.endDate).toBe("2026-12-25");
        return mockJsonResponse({
          rows: [
            {
              keys: ["https://codingcat.dev/post/firebase-app-hosting"],
              clicks: 94,
              impressions: 3420,
            },
          ],
        });
      }
      return mockJsonResponse({ error: "unexpected" }, 404);
    });

    const result = await syncMetricsToLedger(ledger, {
      sources: ["gsc"],
      gscSiteUrl: "https://codingcat.dev/",
      gscServiceAccountJson: saJson,
      fetchImpl: mockFetch as unknown as typeof fetch,
      now: fixedNow,
    });

    expect(result.errors).toEqual([]);
    expect(sawOAuthExchange).toBe(true);
    expect(result.sourcesChecked).toEqual(["gsc"]);

    const updated = ledger.getById("gsc-post")!;
    expect(updated.metrics.searchClicks).toBe(94);
    expect(updated.metrics.searchImpressions).toBe(3420);
    expect(updated.metricsHistory[0]).toEqual({
      capturedAt: fixedNow.toISOString(),
      source: "gsc",
      searchClicks: 94,
      searchImpressions: 3420,
      windowDays: 90,
    });
  });

  it("rolls up DEV.to and Hashnode cross-post views into canonical codingcat.dev parent without deleting mirrors", async () => {
    const ledger = new ActivityLedger(ledgerPath);
    const parent = ledger.add({
      id: "parent-firestore",
      programs: ["gde"],
      activityType: "content-creation",
      contentType: "Articles",
      title: "Firebase Firestore vs Data Connect",
      url: "https://codingcat.dev/post/firebase-firestore-vs-data-connect",
      activityDate: "2026-10-19",
      metrics: { readers: 210 },
      source: "sanity",
    }).record;

    ledger.add({
      id: "mirror-devto",
      programs: ["gde"],
      activityType: "content-creation",
      contentType: "Articles",
      title: "Firebase Firestore vs Data Connect",
      description:
        "Deep dive on Firestore and Data Connect. Original: https://codingcat.dev/post/firebase-firestore-vs-data-connect",
      url: "https://dev.to/codingcatdev/firebase-firestore-vs-data-connect-1a2b",
      activityDate: "2026-10-20",
      metrics: { views: 85 },
      source: "devto",
    });

    ledger.add({
      id: "mirror-hashnode",
      programs: ["gde"],
      activityType: "content-creation",
      contentType: "Articles",
      title: "Firebase Firestore vs Data Connect",
      url: "https://codingcatdev.hashnode.dev/post-firebase-firestore-vs-data-connect",
      activityDate: "2026-10-21",
      metrics: { views: 45 },
      source: "hashnode",
    });

    // Dry-run first: verifies zero ledger mutations
    const dryRes = await syncMetricsToLedger(ledger, {
      sources: ["crosspost"],
      dryRun: true,
      now: fixedNow,
    });
    expect(dryRes.dryRun).toBe(true);
    expect(dryRes.crossPostsLinked).toBe(2);
    expect(ledger.getById(parent.id)?.metrics.crossPostViews).toBeUndefined();
    expect(ledger.getById("mirror-devto")?.isCrossPost).toBe(false);

    // Live rollup
    const liveRes = await syncMetricsToLedger(ledger, {
      sources: ["crosspost"],
      dryRun: false,
      now: fixedNow,
    });
    expect(liveRes.errors).toEqual([]);
    expect(liveRes.crossPostsLinked).toBe(2);

    const updatedParent = ledger.getById(parent.id)!;
    expect(updatedParent.metrics.crossPostViews).toBe(130);
    expect(getActivityReach(updatedParent)).toBe(340);

    // Advocu payload includes rolled-up cross-post views
    const built = buildAdvocuPayload(updatedParent);
    expect(built.payload.metrics).toEqual({ readers: 340 });

    // Mirrors remain in ledger, tagged as cross-posts linked to parent
    const devtoMirror = ledger.getById("mirror-devto")!;
    const hashnodeMirror = ledger.getById("mirror-hashnode")!;
    expect(devtoMirror.isCrossPost).toBe(true);
    expect(devtoMirror.canonicalParentId).toBe(parent.id);
    expect(hashnodeMirror.isCrossPost).toBe(true);
    expect(hashnodeMirror.canonicalParentId).toBe(parent.id);
    expect(ledger.list()).toHaveLength(3);
  });
});

describe("discovery v0.2.0 placeholder removal, competitor exclusion, and cross-post hints", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "codingcat-devrel-disc-v02-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("excludes non-Google competitor posts from GDE unless Google tech is the primary subject", () => {
    expect(
      resolveDiscoveredPrograms(
        "GPT-6.3 Astra in Production: 24-Hour Persistent Mode",
        "GPT-6.3 Astra compared against Gemini and Claude in production",
        ["AI", "OpenAI", "Gemini"]
      )
    ).not.toContain("gde");

    expect(
      resolveDiscoveredPrograms(
        "Anthropic's S-1 Filing Breakdown for Developers",
        "Anthropic's S-1 mentions Google Cloud partnerships",
        ["AI"]
      )
    ).not.toContain("gde");

    expect(
      resolveDiscoveredPrograms(
        "PHP2Shell Critical RCE Vulnerability Explained",
        "PHP2Shell exploit analysis on cloud web servers",
        ["Security", "Web"]
      )
    ).not.toContain("gde");

    expect(
      resolveDiscoveredPrograms(
        "Claude 4.5 Coding Benchmarks",
        "Claude 4.5 compared with Firebase AI Logic",
        ["AI"]
      )
    ).not.toContain("gde");

    // Primary Google subject stays in gde even when comparing against OpenAI/GPT
    expect(
      resolveDiscoveredPrograms(
        "Migrating from OpenAI GPT-5 to Firebase Genkit and Gemini",
        "Step-by-step migration from OpenAI to Firebase Genkit and Gemini",
        ["Firebase", "Gemini"]
      )
    ).toContain("gde");
  });

  it("omits hardcoded placeholder metrics on Sanity/YouTube discovery and marks DEV.to/Hashnode mirrors as cross-posts", async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.includes("api.sanity.io")) {
        return mockJsonResponse({
          result: [
            {
              _id: "post-firebase",
              _type: "post",
              title: "Firebase App Check Deep Dive",
              slug: "firebase-app-check",
              date: "2026-11-10",
              excerpt: "Protect Firebase apps with App Check.",
              tags: ["Firebase"],
            },
            {
              _id: "post-openai",
              _type: "post",
              title: "GPT-6.3 Astra Pricing Analysis",
              slug: "gpt-6-3-astra",
              date: "2026-11-12",
              excerpt: "Comparing GPT-6.3 Astra against Gemini pricing.",
              tags: ["OpenAI", "Gemini"],
            },
          ],
        });
      }

      if (url.includes("googleapis.com/youtube/v3/search")) {
        return mockJsonResponse({
          items: [
            {
              id: { videoId: "ytReal123" },
              snippet: {
                title: "Angular Signals and Firebase Studio",
                description: "Hands-on Angular Signals demo.",
                publishedAt: "2026-11-14T12:00:00Z",
              },
            },
          ],
        });
      }

      if (url.includes("dev.to/api/articles")) {
        return mockJsonResponse([
          {
            id: 505,
            title: "Firebase App Check Deep Dive",
            description: "Cross-posted guide.",
            url: "https://dev.to/codingcatdev/firebase-app-check-9z8y",
            canonical_url: "https://codingcat.dev/post/firebase-app-check",
            published_at: "2026-11-11T10:00:00Z",
            tag_list: ["firebase"],
            page_views_count: 165,
          },
        ]);
      }

      if (url.includes("gql-beta.hashnode.com")) {
        return mockJsonResponse({
          data: {
            publication: {
              posts: {
                edges: [
                  {
                    node: {
                      id: "hn-505",
                      title: "Firebase App Check Deep Dive",
                      brief: "Original: https://codingcat.dev/post/firebase-app-check",
                      url: "https://codingcatdev.hashnode.dev/post-firebase-app-check",
                      canonicalUrl: "https://codingcat.dev/post/firebase-app-check",
                      publishedAt: "2026-11-11T12:00:00Z",
                      views: 75,
                      tags: [{ name: "Firebase" }],
                    },
                  },
                ],
              },
            },
          },
        });
      }

      return mockJsonResponse({ error: "unexpected" }, 404);
    });

    const discovered = await discoverActivities({
      sources: ["sanity", "youtube", "devto", "hashnode"],
      youtubeApiKey: "test-yt-key",
      devtoUsername: "codingcatdev",
      hashnodeHost: "codingcatdev.hashnode.dev",
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    expect(discovered.errors).toEqual([]);

    const sanityFirebase = discovered.items.find(
      (i) => i.url === "https://codingcat.dev/post/firebase-app-check"
    );
    expect(sanityFirebase?.metrics).toEqual({});
    expect(sanityFirebase?.programs).toContain("gde");

    const sanityOpenAi = discovered.items.find(
      (i) => i.url === "https://codingcat.dev/post/gpt-6-3-astra"
    );
    expect(sanityOpenAi?.programs).not.toContain("gde");

    const ytVideo = discovered.items.find((i) => i.source === "youtube");
    expect(ytVideo?.metrics).toEqual({});

    const devtoMirror = discovered.items.find((i) => i.source === "devto");
    expect(devtoMirror?.url).toBe("https://dev.to/codingcatdev/firebase-app-check-9z8y");
    expect(devtoMirror?.isCrossPost).toBe(true);
    expect(devtoMirror?.metrics?.views).toBe(165);

    const hashnodeMirror = discovered.items.find((i) => i.source === "hashnode");
    expect(hashnodeMirror?.isCrossPost).toBe(true);
    expect(hashnodeMirror?.metrics?.views).toBe(75);

    // Sync to ledger links canonicalParentId automatically when parent is added first
    const ledger = new ActivityLedger(path.join(tmpDir, "disc-ledger.json"));
    const synced = await syncSourcesToLedger(ledger, {
      sources: ["sanity", "devto", "hashnode"],
      devtoUsername: "codingcatdev",
      hashnodeHost: "codingcatdev.hashnode.dev",
      dryRun: false,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(synced.added.length).toBe(4);
    const parent = ledger.findByUrl("https://codingcat.dev/post/firebase-app-check")!;
    const savedDevto = ledger.findByUrl("https://dev.to/codingcatdev/firebase-app-check-9z8y")!;
    expect(savedDevto.isCrossPost).toBe(true);
    expect(savedDevto.canonicalParentId).toBe(parent.id);
  });
});

describe("Alfredo Morresi GDE audit compliance in Advocu adapter", () => {
  const fixedNow = new Date("2026-12-25T12:00:00.000Z");

  it("enforces 14-day maturity gate, 50 real audience floor, cross-post skip, description warning, and drafts portal URL", async () => {
    expect(computeActivityAgeDays("2026-12-11", fixedNow)).toBe(14);
    expect(computeActivityAgeDays("2026-12-12", fixedNow)).toBe(13);

    const shortDescValidation = advocuAdapter.validate(
      makeActivity({ description: "Short summary." })
    );
    expect(shortDescValidation.valid).toBe(true);
    expect(shortDescValidation.warnings.some((w) => w.includes("40 characters"))).toBe(true);

    const goodDescValidation = advocuAdapter.validate(makeActivity());
    expect(goodDescValidation.warnings.some((w) => w.includes("40 characters"))).toBe(false);

    const eligible = makeActivity({
      id: "eligible-1",
      activityDate: "2026-12-01",
      metrics: { readers: 180 },
    });
    const maturing = makeActivity({
      id: "maturing-1",
      title: "Too New Gemini Article",
      activityDate: "2026-12-20",
      metrics: { readers: 350 },
    });
    const lowReach = makeActivity({
      id: "low-reach-1",
      title: "Low Audience Firebase Article",
      activityDate: "2026-11-01",
      metrics: { readers: 49 },
    });
    const crossPost = makeActivity({
      id: "cross-post-1",
      title: "DEV.to Cross-post Mirror",
      activityDate: "2026-11-01",
      metrics: { views: 400 },
      isCrossPost: true,
      canonicalParentId: "eligible-1",
    });
    const speakingSmallAudience = makeActivity({
      id: "talk-1",
      activityType: "public-speaking",
      contentType: "Talks",
      title: "Local GDG Meetup Talk on Firebase",
      activityDate: "2026-11-20",
      metrics: { attendees: 25 },
    });

    const fetchSpy = vi.fn(async () => mockJsonResponse({ id: "never" }, 201));

    const result = await advocuAdapter.submit(
      [eligible, maturing, lowReach, crossPost, speakingSmallAudience],
      {
        dryRun: true,
        now: fixedNow,
        fetchImpl: fetchSpy as unknown as typeof fetch,
      }
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.draftsPortalUrl).toBe(ADVOCU_DRAFTS_URL);
    expect(result.draftsPortalUrl).toBe("https://gde.advocu.com/home/activities/drafts");
    expect(result.attempted).toBe(2);
    expect(result.succeeded).toBe(2);
    expect(result.results.map((r) => r.activityId)).toEqual(["eligible-1", "talk-1"]);
    expect(result.skipped).toHaveLength(3);

    const skippedById = new Map(result.skipped!.map((s) => [s.activityId, s]));
    expect(skippedById.get("maturing-1")?.reason).toBe(
      "maturing (wait 14 days for view counts to settle per GDE guidelines)"
    );
    expect(skippedById.get("low-reach-1")?.reason).toBe(
      "below 50 real audience floor per GDE guidelines"
    );
    expect(skippedById.get("cross-post-1")?.reason).toContain("cross-post");

    // Overrides: includeMaturing, minReach: 0, skipCrossPosts: false
    const overrideResult = await advocuAdapter.submit(
      [eligible, maturing, lowReach, crossPost],
      {
        dryRun: true,
        includeMaturing: true,
        minReach: 0,
        skipCrossPosts: false,
        now: fixedNow,
        fetchImpl: fetchSpy as unknown as typeof fetch,
      }
    );
    expect(overrideResult.attempted).toBe(4);
    expect(overrideResult.skipped).toEqual([]);
  });

  it("enforces PATCH >= 2x AND >= +500 growth threshold with strict dryRun safety", async () => {
    const notSubmitted = makeActivity({
      id: "patch-no-id",
      metrics: { readers: 2000 },
      lastAdvocuReportedReach: 200,
      externalIds: {},
    });
    const underDelta = makeActivity({
      id: "patch-under-delta",
      metrics: { readers: 300 }, // 3x growth, but only +200 (< +500)
      lastAdvocuReportedReach: 100,
      externalIds: { advocu: "adv-101" },
    });
    const underMultiplier = makeActivity({
      id: "patch-under-mult",
      metrics: { readers: 1600 }, // +600 growth, but only 1.6x (< 2x)
      lastAdvocuReportedReach: 1000,
      externalIds: { advocu: "adv-102" },
    });
    const qualified = makeActivity({
      id: "patch-qualified",
      metrics: { readers: 1000, crossPostViews: 200 }, // 1200 total: 2.4x AND +700 over 500
      lastAdvocuReportedReach: 500,
      externalIds: { advocu: "adv-103" },
    });

    const fetchSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/activities/adv-103") && init?.method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { metrics?: { readers?: number } };
        expect(body.metrics?.readers).toBe(1200);
        return mockJsonResponse({ id: "adv-103", updated: true }, 200);
      }
      return mockJsonResponse({ error: "unexpected" }, 404);
    });

    // Dry-run via submit({ patchOnly: true }) makes zero network calls
    const dryPatch = await advocuAdapter.submit(
      [notSubmitted, underDelta, underMultiplier, qualified],
      {
        dryRun: true,
        patchOnly: true,
        now: fixedNow,
        fetchImpl: fetchSpy as unknown as typeof fetch,
      }
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(dryPatch.draftsPortalUrl).toBe(ADVOCU_DRAFTS_URL);
    expect(dryPatch.attempted).toBe(1);
    expect(dryPatch.succeeded).toBe(1);
    expect(dryPatch.skipped).toHaveLength(3);
    expect(dryPatch.results[0]).toMatchObject({
      activityId: "patch-qualified",
      remoteId: "adv-103",
      dryRun: true,
      submitted: false,
      payload: { metrics: { readers: 1200 } },
    });

    // Live PATCH sends exactly 1 PATCH request for qualified item
    const livePatch = await patchEligibleAdvocuMetrics(
      [notSubmitted, underDelta, underMultiplier, qualified],
      {
        dryRun: false,
        token: "test-advocu-token",
        apiUrl: "https://mock.advocu.local/v1/gde",
        now: fixedNow,
        fetchImpl: fetchSpy as unknown as typeof fetch,
      }
    );

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(livePatch.attempted).toBe(1);
    expect(livePatch.succeeded).toBe(1);
    expect(livePatch.failed).toBe(0);
    expect(livePatch.results[0]?.submitted).toBe(true);
    expect(livePatch.results[0]?.remoteId).toBe("adv-103");
  });
});
