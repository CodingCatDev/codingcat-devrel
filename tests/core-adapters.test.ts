import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADVOCU_DRAFT_TYPES,
  ActivityLedger,
  DEFAULT_LEDGER_PATH,
  advocuAdapter,
  buildAdvocuPayload,
  createProgramAdapter,
  discoverActivities,
  escapeCsvCell,
  fetchAdvocuActivities,
  formatCsv,
  formatMarkdownTable,
  getActivityReach,
  getAdapter,
  getQuarter,
  inferPrograms,
  listAdapters,
  loadEnvDefaults,
  mapToAdvocuTags,
  normalizeUrl,
  patchAdvocuActivity,
  registerAdapter,
  resolveLedgerPath,
  syncSourcesToLedger,
  type ActivityRecord,
  type ExportFormat,
} from "../src/index.js";

function makeActivity(overrides: Partial<ActivityRecord> = {}): ActivityRecord {
  const now = "2026-11-15T12:00:00.000Z";
  return {
    id: overrides.id ?? "act-1",
    programs: overrides.programs ?? ["gde"],
    activityType: overrides.activityType ?? "content-creation",
    contentType: overrides.contentType ?? "Articles",
    title: overrides.title ?? "Building Web AI Apps with Firebase and Gemini",
    description: overrides.description ?? "Hands-on walkthrough covering Firebase Genkit and Gemini.",
    url: overrides.url ?? "https://codingcat.dev/post/web-ai-firebase",
    canonicalUrl: overrides.canonicalUrl ?? "https://codingcat.dev/post/web-ai-firebase",
    activityDate: overrides.activityDate ?? "2026-11-10",
    tags: overrides.tags ?? ["Firebase", "AI - Gemini"],
    metrics: overrides.metrics ?? { readers: 420 },
    metricsHistory: overrides.metricsHistory ?? [],
    isCrossPost: overrides.isCrossPost ?? false,
    source: overrides.source ?? "manual",
    status: overrides.status ?? "logged",
    private: overrides.private ?? false,
    externalIds: overrides.externalIds ?? {},
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
    ...overrides,
  };
}

function mockJsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("core ledger, normalization, and reporting", () => {
  let tmpDir: string;
  let ledgerPath: string;
  const originalDataFile = process.env.CODINGCAT_DEVREL_DATA_FILE;

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "codingcat-devrel-test-"));
    ledgerPath = path.join(tmpDir, "ledger.json");
    delete process.env.CODINGCAT_DEVREL_DATA_FILE;
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
    if (originalDataFile === undefined) {
      delete process.env.CODINGCAT_DEVREL_DATA_FILE;
    } else {
      process.env.CODINGCAT_DEVREL_DATA_FILE = originalDataFile;
    }
  });

  it("resolves ledger path with CLI > env > default priority", () => {
    expect(resolveLedgerPath()).toBe(DEFAULT_LEDGER_PATH);

    process.env.CODINGCAT_DEVREL_DATA_FILE = path.join(tmpDir, "from-env.json");
    expect(resolveLedgerPath()).toBe(path.resolve(tmpDir, "from-env.json"));
    expect(resolveLedgerPath(ledgerPath)).toBe(path.resolve(ledgerPath));
  });

  it("normalizes URLs including host case, trailing slash, tracking params, and youtu.be", () => {
    expect(
      normalizeUrl("https://CODINGCAT.DEV/post/gemini-web-ai///?utm_source=x&utm_medium=social&ref=home&fbclid=123&tab=code")
    ).toBe("https://codingcat.dev/post/gemini-web-ai?tab=code");

    expect(
      normalizeUrl("https://youtu.be/abc123XYZ?utm_campaign=launch&si=keepme")
    ).toBe("https://www.youtube.com/watch?v=abc123XYZ&si=keepme");

    expect(normalizeUrl("https://CodingCat.dev/")).toBe("https://codingcat.dev");
  });

  it("computes quarters and activity reach accurately", () => {
    expect(getQuarter("2026-01-15")).toBe("2026-Q1");
    expect(getQuarter("2026-04-01")).toBe("2026-Q2");
    expect(getQuarter("2026-09-30")).toBe("2026-Q3");
    expect(getQuarter("2026-12-24")).toBe("2026-Q4");

    const act = makeActivity({
      metrics: {
        readers: 100,
        views: 200,
        attendees: 50,
        inPersonAttendees: 30,
        impact: 25,
        stars: 15,
        timeSpent: 60,
        prs: 4,
      },
    });
    expect(getActivityReach(act)).toBe(390);
  });

  it("writes atomically, deduplicates by canonical URL, merges programs/tags, updates, and removes", () => {
    const ledger = new ActivityLedger(ledgerPath);
    expect(ledger.load().activities).toHaveLength(0);

    const first = ledger.add({
      programs: ["gde"],
      activityType: "content-creation",
      contentType: "Videos",
      title: "Chrome Built-in AI Demo",
      url: "https://youtu.be/video99?utm_source=twitter",
      activityDate: "2026-10-20",
      tags: ["Web - AI for Web Developers"],
      metrics: { views: 500 },
      source: "youtube",
    });

    expect(first.duplicate).toBe(false);
    expect(first.record.canonicalUrl).toBe("https://www.youtube.com/watch?v=video99");

    // Atomic write should leave no lingering .tmp files
    const filesInDir = readdirSync(tmpDir);
    expect(filesInDir).toEqual(["ledger.json"]);

    const dup = ledger.add({
      programs: ["cloudflare", "gde"],
      activityType: "content-creation",
      contentType: "Videos",
      title: "Chrome Built-in AI Demo (Duplicate)",
      url: "https://www.youtube.com/watch?v=video99&fbclid=999",
      activityDate: "2026-10-20",
      tags: ["Web - AI for Web Developers", "Cloudflare Workers"],
      metrics: { views: 900 },
      source: "manual",
    });

    expect(dup.duplicate).toBe(true);
    expect(dup.record.id).toBe(first.record.id);
    expect(dup.record.programs).toEqual(["gde", "cloudflare"]);
    expect(dup.record.tags).toEqual(["Web - AI for Web Developers", "Cloudflare Workers"]);
    expect(ledger.list()).toHaveLength(1);

    expect(ledger.findByUrl("https://youtu.be/video99")?.id).toBe(first.record.id);
    expect(ledger.getById(first.record.id)?.title).toBe("Chrome Built-in AI Demo");

    const updated = ledger.update(first.record.id, {
      status: "submitted",
      metrics: { readers: 120 },
      externalIds: { advocu: "adv-42" },
    });
    expect(updated?.status).toBe("submitted");
    expect(updated?.metrics).toEqual({ views: 500, readers: 120 });
    expect(updated?.externalIds).toEqual({ advocu: "adv-42" });

    expect(ledger.remove(first.record.id)).toBe(true);
    expect(ledger.remove(first.record.id)).toBe(false);
    expect(ledger.list()).toHaveLength(0);
  });

  it("filters and summarizes quarterly activity reports", () => {
    const ledger = new ActivityLedger(ledgerPath);
    ledger.add({
      programs: ["gde", "cloudflare"],
      activityType: "content-creation",
      contentType: "Articles",
      title: "Deploying Gemini on Cloudflare Workers",
      url: "https://codingcat.dev/post/gemini-workers",
      activityDate: "2026-10-15",
      metrics: { readers: 600 },
      tags: ["AI - Gemini", "Workers"],
      source: "sanity",
    });
    ledger.add({
      programs: ["aws-cb"],
      activityType: "public-speaking",
      contentType: "Talks",
      title: "Serverless AWS Lambda Workshop",
      url: "https://codingcat.dev/podcast/aws-lambda",
      activityDate: "2026-06-10",
      metrics: { attendees: 150 },
      tags: ["AWS"],
      source: "manual",
    });

    expect(ledger.list({ quarter: "2026-Q4" })).toHaveLength(1);
    expect(ledger.list({ program: "aws-cb" })).toHaveLength(1);
    expect(ledger.list({ query: "cloudflare" })).toHaveLength(1);

    const summary = ledger.summarize();
    expect(summary.totalActivities).toBe(2);
    expect(summary.totalReach).toBe(750);
    expect(summary.byProgram).toEqual({ gde: 1, cloudflare: 1, "aws-cb": 1 });
    expect(summary.byQuarter["2026-Q4"]).toEqual({ count: 1, reach: 600 });
    expect(summary.byQuarter["2026-Q2"]).toEqual({ count: 1, reach: 150 });
    expect(summary.dateRange).toEqual({ from: "2026-06-10", to: "2026-10-15" });
  });

  it("loads .env defaults without overwriting non-placeholder env vars", () => {
    const envFile = path.join(tmpDir, "test.env");
    writeFileSync(
      envFile,
      [
        "# Comment line",
        "CC_TEST_EXISTING=from-file",
        "CC_TEST_PLACEHOLDER_REPLACE=resolved-value",
        "CC_TEST_SKIP_PLACEHOLDER=REPLACE_WITH_SECRET",
        "export CC_TEST_QUOTED=\"quoted-value\"",
      ].join("\n"),
      "utf8"
    );

    process.env.CC_TEST_EXISTING = "already-set";
    process.env.CC_TEST_PLACEHOLDER_REPLACE = "REPLACE_WITH_TOKEN";
    delete process.env.CC_TEST_SKIP_PLACEHOLDER;
    delete process.env.CC_TEST_QUOTED;

    try {
      loadEnvDefaults([envFile]);
      expect(process.env.CC_TEST_EXISTING).toBe("already-set");
      expect(process.env.CC_TEST_PLACEHOLDER_REPLACE).toBe("resolved-value");
      expect(process.env.CC_TEST_SKIP_PLACEHOLDER).toBeUndefined();
      expect(process.env.CC_TEST_QUOTED).toBe("quoted-value");
    } finally {
      delete process.env.CC_TEST_EXISTING;
      delete process.env.CC_TEST_PLACEHOLDER_REPLACE;
      delete process.env.CC_TEST_SKIP_PLACEHOLDER;
      delete process.env.CC_TEST_QUOTED;
    }
  });
});

describe("activity discovery across all 5 sources", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "codingcat-devrel-disc-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("discovers Sanity Blog Posts/Podcasts/Courses, YouTube, DEV.to, Hashnode, and GitHub via mocked fetch", async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

      if (url.includes("api.sanity.io")) {
        return mockJsonResponse({
          result: [
            {
              _id: "post-1",
              _type: "post",
              title: "Firebase Genkit with Gemini Blog Post",
              slug: "firebase-genkit-gemini",
              date: "2026-11-01",
              excerpt: "Building AI flows with Firebase Genkit and Gemini.",
              tags: ["Firebase", "Gemini"],
            },
            {
              _id: "pod-1",
              _type: "podcast",
              title: "Cloudflare Workers and D1 Deep Dive",
              slug: "cloudflare-workers-d1",
              date: "2026-11-02",
              excerpt: "Edge databases on Cloudflare Workers.",
              tags: ["Cloudflare"],
            },
            {
              _id: "course-1",
              _type: "course",
              title: "Complete Sanity Studio Course",
              slug: "sanity-studio-course",
              date: "2026-11-03",
              excerpt: "Learn GROQ and Sanity Studio.",
              tags: ["Sanity"],
            },
          ],
        });
      }

      if (url.includes("googleapis.com/youtube/v3/search")) {
        return mockJsonResponse({
          items: [
            {
              id: { videoId: "yt12345" },
              snippet: {
                title: "Chrome WebMCP and Gemini Demo",
                description: "Testing WebMCP in Chrome DevTools.",
                publishedAt: "2026-11-04T15:00:00Z",
              },
            },
          ],
        });
      }

      if (url.includes("dev.to/api/articles")) {
        return mockJsonResponse([
          {
            id: 777,
            title: "Serverless AWS Lambda with TypeScript",
            description: "AWS Community Builders guide.",
            canonical_url: "https://codingcat.dev/post/aws-lambda-ts",
            published_at: "2026-11-05T10:00:00Z",
            tag_list: ["aws", "lambda"],
            page_views_count: 880,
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
                      id: "hn-1",
                      title: "Azure Playwright End-to-End Testing",
                      brief: "Running Playwright in Azure CI.",
                      url: "https://blog.example.dev/azure-playwright",
                      publishedAt: "2026-11-06T09:00:00Z",
                      views: 410,
                      tags: [{ name: "Azure" }, { name: "Playwright" }],
                    },
                  },
                ],
              },
            },
          },
        });
      }

      if (url.includes("/rss.xml")) {
        const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>CodingCat.dev</title>
<item>
  <title><![CDATA[Azure Playwright End-to-End Testing]]></title>
  <description><![CDATA[Running Playwright in Azure CI.]]></description>
  <link>https://blog.example.dev/azure-playwright</link>
  <guid>hn-1</guid>
  <category><![CDATA[Azure]]></category>
  <category><![CDATA[Playwright]]></category>
  <pubDate>Fri, 06 Nov 2026 09:00:00 GMT</pubDate>
</item>
</channel></rss>`;
        return new Response(rssXml, {
          status: 200,
          headers: { "Content-Type": "application/rss+xml" },
        });
      }

      if (url.includes("api.github.com/users/")) {
        return mockJsonResponse([
          {
            id: 9001,
            name: "codingcat-devrel",
            full_name: "CodingCatDev/codingcat-devrel",
            description: "Local-first DevRel MCP server for GitHub Stars and GDE.",
            html_url: "https://github.com/CodingCatDev/codingcat-devrel",
            pushed_at: "2026-11-07T08:00:00Z",
            stargazers_count: 42,
            topics: ["mcp", "devrel", "github"],
            language: "TypeScript",
            fork: false,
          },
          {
            id: 9002,
            name: "forked-repo",
            full_name: "CodingCatDev/forked-repo",
            html_url: "https://github.com/CodingCatDev/forked-repo",
            pushed_at: "2026-11-07T08:00:00Z",
            fork: true,
          },
        ]);
      }

      return mockJsonResponse({ error: "unexpected URL" }, 404);
    });

    const result = await discoverActivities({
      sources: ["sanity", "youtube", "devto", "hashnode", "github"],
      since: "2026-10-01",
      youtubeApiKey: "fake-yt-key-for-test",
      devtoUsername: "codingcatdev",
      hashnodeHost: "blog.example.dev",
      githubUsername: "CodingCatDev",
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    expect(result.errors).toEqual([]);
    expect(result.sourcesSkipped).toEqual([]);
    expect(result.sourcesChecked).toEqual(["sanity", "youtube", "devto", "hashnode", "github"]);
    expect(result.items).toHaveLength(7);

    const sanityPost = result.items.find((i) => i.url === "https://codingcat.dev/post/firebase-genkit-gemini");
    expect(sanityPost?.contentType).toBe("Articles");
    expect(sanityPost?.programs).toContain("gde");
    expect(sanityPost?.metrics).toEqual({});

    const sanityPodcast = result.items.find((i) => i.url === "https://codingcat.dev/podcast/cloudflare-workers-d1");
    expect(sanityPodcast?.contentType).toBe("Podcasts");
    expect(sanityPodcast?.programs).toContain("cloudflare");

    const sanityCourse = result.items.find((i) => i.url === "https://codingcat.dev/course/sanity-studio-course");
    expect(sanityCourse?.contentType).toBe("Courses");
    expect(sanityCourse?.programs).toContain("sanity-ambassador");

    const ytItem = result.items.find((i) => i.source === "youtube");
    expect(ytItem?.url).toBe("https://www.youtube.com/watch?v=yt12345");
    expect(ytItem?.programs).toContain("gde");
    expect(ytItem?.metrics).toEqual({});

    const devtoItem = result.items.find((i) => i.source === "devto");
    expect(devtoItem?.programs).toContain("aws-cb");
    expect(devtoItem?.metrics?.views).toBe(880);

    const hashnodeItem = result.items.find((i) => i.source === "hashnode");
    expect(hashnodeItem?.programs).toContain("microsoft-mvp");

    const githubItem = result.items.find((i) => i.source === "github");
    expect(githubItem?.programs).toContain("github-stars");
    expect(githubItem?.metrics?.stars).toBe(42);

    // Sync to ledger: dry-run writes nothing, live sync writes and dedupes on repeat
    const ledger = new ActivityLedger(path.join(tmpDir, "sync-ledger.json"));
    const drySync = await syncSourcesToLedger(ledger, {
      sources: ["sanity", "youtube", "devto", "hashnode", "github"],
      since: "2026-10-01",
      youtubeApiKey: "fake-yt-key-for-test",
      devtoUsername: "codingcatdev",
      hashnodeHost: "blog.example.dev",
      githubUsername: "CodingCatDev",
      dryRun: true,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(drySync.dryRun).toBe(true);
    expect(drySync.wouldAdd).toHaveLength(7);
    expect(ledger.list()).toHaveLength(0);

    const liveSync = await syncSourcesToLedger(ledger, {
      sources: ["sanity", "youtube", "devto", "hashnode", "github"],
      since: "2026-10-01",
      youtubeApiKey: "fake-yt-key-for-test",
      devtoUsername: "codingcatdev",
      hashnodeHost: "blog.example.dev",
      githubUsername: "CodingCatDev",
      dryRun: false,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(liveSync.added).toHaveLength(7);
    expect(liveSync.duplicates).toHaveLength(0);
    expect(ledger.list()).toHaveLength(7);

    const secondSync = await syncSourcesToLedger(ledger, {
      sources: ["sanity"],
      since: "2026-10-01",
      dryRun: false,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(secondSync.added).toHaveLength(0);
    expect(secondSync.duplicates).toHaveLength(3);
  });
});

describe("multi-program adapters, utilities, and Advocu dry-run safety", () => {
  it("registers all 8 built-in adapters and supports custom extensible adapters", () => {
    const builtInIds = [
      "gde",
      "aws-cb",
      "aws-heroes",
      "github-stars",
      "cloudflare",
      "microsoft-mvp",
      "sanity-ambassador",
      "generic",
    ];
    const registeredIds = listAdapters().map((a) => a.id);
    for (const id of builtInIds) {
      expect(registeredIds).toContain(id);
      expect(getAdapter(id)).toBeDefined();
    }

    const custom = createProgramAdapter({
      id: "supabase-squad",
      name: "Supabase Squad",
      description: "Tracks Supabase community content.",
      requireUrlForContent: true,
    });
    registerAdapter(custom);
    expect(getAdapter("supabase-squad")?.name).toBe("Supabase Squad");
  });

  it("validates and exports CSV, JSON, and Markdown cleanly across all 8 built-in adapters", () => {
    const sampleActivities: ActivityRecord[] = [
      makeActivity({
        id: "a1",
        programs: ["gde", "aws-cb", "aws-heroes", "github-stars", "cloudflare", "microsoft-mvp", "sanity-ambassador", "generic"],
        title: "Fullstack AI with Firebase, AWS Lambda, Cloudflare Workers, Sanity, Azure, and GitHub",
        description: "Covers quotes \"like this\", commas, and multi-cloud Workflows.",
        url: "https://codingcat.dev/post/multi-cloud-ai",
        activityDate: "2026-11-12",
        tags: ["Firebase", "AWS", "Cloudflare Workers", "Sanity", "Azure"],
        metrics: { readers: 1200, stars: 35, prs: 2 },
      }),
    ];

    const builtInIds = [
      "gde",
      "aws-cb",
      "aws-heroes",
      "github-stars",
      "cloudflare",
      "microsoft-mvp",
      "sanity-ambassador",
      "generic",
    ];
    const formats: ExportFormat[] = ["csv", "json", "markdown"];

    for (const id of builtInIds) {
      const adapter = getAdapter(id)!;
      const validResult = adapter.validate(sampleActivities[0]!);
      expect(validResult.valid).toBe(true);

      const invalidResult = adapter.validate(
        makeActivity({ title: "Hi", activityDate: "bad-date", url: undefined })
      );
      expect(invalidResult.valid).toBe(false);
      expect(invalidResult.errors.length).toBeGreaterThan(0);

      for (const fmt of formats) {
        const exported = adapter.formatExport(sampleActivities, fmt, { quarter: "2026-Q4" });
        expect(exported.program).toBe(id);
        expect(exported.format).toBe(fmt);
        expect(exported.count).toBe(1);
        expect(exported.summary.totalReach).toBe(1235);
        expect(exported.content).not.toMatch(/[\u2014\u2013]/);

        if (fmt === "json") {
          const parsed = JSON.parse(exported.content) as { count: number; program: string };
          expect(parsed.count).toBe(1);
          expect(parsed.program).toBe(id);
        } else if (fmt === "csv") {
          expect(exported.content.split("\n").length).toBeGreaterThanOrEqual(2);
        } else {
          expect(exported.content).toContain("# ");
          expect(exported.content).toContain("| ");
        }
      }
    }

    expect(escapeCsvCell('Hello, "World"')).toBe('"Hello, ""World"""');
    expect(formatCsv(["A", "B"], [["1,2", "ok"]])).toContain('"1,2",ok');
    expect(formatMarkdownTable(["Col1", "Col2"], [["a|b", "c"]])).toContain("a\\|b");
    expect(inferPrograms("Building with Cloudflare D1 and Firebase Genkit")).toEqual(
      expect.arrayContaining(["gde", "cloudflare"])
    );
  });

  it("maps Advocu tags accurately and builds payloads for all 7 Advocu draft types", () => {
    expect(ADVOCU_DRAFT_TYPES).toEqual([
      "content-creation",
      "public-speaking",
      "workshop",
      "mentoring",
      "product-feedback-given",
      "interaction-with-googlers",
      "stories",
    ]);

    expect(mapToAdvocuTags("Firebase Genkit with Gemini and Chrome WebMCP")).toEqual([
      "Firebase",
      "Firebase - Genkit",
      "Web - DevTools & Browser Automation",
      "AI - Gemini",
      "AI",
    ]);
    expect(
      mapToAdvocuTags("Firebase Genkit Gemini Angular Android Flutter Google Cloud WebMCP")
    ).toHaveLength(5);
    expect(mapToAdvocuTags("Unrelated gardening topic")).toEqual(["Web"]);

    const cases: Array<{ type: (typeof ADVOCU_DRAFT_TYPES)[number]; patch: Partial<ActivityRecord> }> = [
      {
        type: "content-creation",
        patch: { contentType: "Courses", metrics: { views: 800 } },
      },
      {
        type: "public-speaking",
        patch: {
          eventFormat: "Hybrid",
          country: "United States",
          city: "Grand Rapids",
          metrics: { attendees: 120, inPersonAttendees: 45 },
        },
      },
      {
        type: "workshop",
        patch: {
          eventFormat: "In-Person",
          country: "United States",
          city: "Chicago",
          metrics: { attendees: 40 },
        },
      },
      {
        type: "mentoring",
        patch: { eventFormat: "Virtual", metrics: { attendees: 12 } },
      },
      {
        type: "product-feedback-given",
        patch: { productDescription: "Feedback on Chrome Prompt API ergonomics", metrics: { timeSpent: 45 } },
      },
      {
        type: "interaction-with-googlers",
        patch: {
          interactionFormat: "Office Hours",
          interactionType: "Roadmap Review",
          metrics: { timeSpent: 60 },
        },
      },
      {
        type: "stories",
        patch: {
          whyIsSignificant: "Helped 500 developers ship Web AI apps.",
          significanceType: "Developer Impact",
          metrics: { impact: 500 },
        },
      },
    ];

    for (const c of cases) {
      const built = buildAdvocuPayload(makeActivity({ activityType: c.type, ...c.patch }));
      expect(built.draftType).toBe(c.type);
      expect(built.payload.title).toBeTruthy();
      expect(built.payload.metrics).toBeDefined();
    }

    const speakingPayload = buildAdvocuPayload(
      makeActivity({
        activityType: "public-speaking",
        eventFormat: "Hybrid",
        country: "United States",
        city: "Grand Rapids",
        metrics: { attendees: 120, inPersonAttendees: 45 },
      })
    );
    expect(speakingPayload.payload.eventFormat).toBe("Hybrid");
    expect(speakingPayload.payload.country).toBe("United States");
    expect(speakingPayload.payload.metrics).toEqual({ attendees: 120, inPersonAttendees: 45 });
  });

  it("guarantees zero HTTP calls in Advocu submit dryRun mode and supports mocked 429 retry + GET/PATCH", async () => {
    const fetchSpy = vi.fn(async () => mockJsonResponse({ id: "should-not-run" }, 201));

    const dryResult = await advocuAdapter.submit(
      [makeActivity({ id: "dry-1" })],
      {
        dryRun: true,
        token: "fake-token",
        fetchImpl: fetchSpy as unknown as typeof fetch,
      }
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(dryResult.dryRun).toBe(true);
    expect(dryResult.succeeded).toBe(1);
    expect(dryResult.failed).toBe(0);
    expect(dryResult.results[0]?.submitted).toBe(false);
    expect(dryResult.results[0]?.payload).toBeDefined();

    // Mock live submit with 429 retry backoff (retryDelayMs: 0 for fast unit test)
    let calls = 0;
    const retryFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      calls += 1;
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/activity-drafts/content-creation") && init?.method === "POST") {
        if (calls === 1) {
          return new Response("Rate limited", { status: 429, headers: { "Retry-After": "0" } });
        }
        return mockJsonResponse({ id: "advocu-draft-99" }, 201);
      }
      if (url.includes("/activities?page=1") && init?.method === "GET") {
        return mockJsonResponse({ items: [{ id: "advocu-draft-99" }] }, 200);
      }
      if (url.endsWith("/activities/advocu-draft-99") && init?.method === "PATCH") {
        return mockJsonResponse({ id: "advocu-draft-99", title: "Updated" }, 200);
      }
      return mockJsonResponse({ error: "unexpected" }, 404);
    });

    const liveResult = await advocuAdapter.submit(
      [makeActivity({ id: "live-1" })],
      {
        dryRun: false,
        token: "test-bearer-token",
        apiUrl: "https://mock.advocu.local/v1/gde",
        retryDelayMs: 0,
        fetchImpl: retryFetch as unknown as typeof fetch,
      }
    );

    expect(calls).toBe(2);
    expect(liveResult.succeeded).toBe(1);
    expect(liveResult.results[0]?.submitted).toBe(true);
    expect(liveResult.results[0]?.remoteId).toBe("advocu-draft-99");

    const fetched = await fetchAdvocuActivities({
      token: "test-bearer-token",
      apiUrl: "https://mock.advocu.local/v1/gde",
      page: 1,
      fetchImpl: retryFetch as unknown as typeof fetch,
    });
    expect(fetched).toEqual({ items: [{ id: "advocu-draft-99" }] });

    const patched = await patchAdvocuActivity(
      "advocu-draft-99",
      { title: "Updated" },
      {
        token: "test-bearer-token",
        apiUrl: "https://mock.advocu.local/v1/gde",
        fetchImpl: retryFetch as unknown as typeof fetch,
      }
    );
    expect(patched).toEqual({ id: "advocu-draft-99", title: "Updated" });
  });
});
