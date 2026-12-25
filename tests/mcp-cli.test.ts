import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { formatCliHelp, parseCliArgs, runCli, type CliIo } from "../src/cli/index.js";
import { ADVOCU_DRAFTS_URL, ActivityLedger } from "../src/core/index.js";
import {
  APP_RESOURCE_MIME_TYPE,
  APP_RESOURCE_URI,
  createDevRelMcpServer,
  REGISTERED_TOOL_NAMES,
  SERVER_VERSION,
} from "../src/mcp/server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const DIST_CLI_PATH = path.join(ROOT_DIR, "dist", "cli.mjs");

const FORBIDDEN_YELLOWS = /#(fef08a|facc15|fde047|eab308|fbbf24|f59e0b|fffbeb|fef9c3)/i;
const FORBIDDEN_DASHES = /[\u2014\u2013]/;

function createCapturedIo(): { io: CliIo; stdout: string[]; stderr: string[] } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stdout,
    stderr,
    io: {
      stdout: (text) => stdout.push(text),
      stderr: (text) => stderr.push(text),
    },
  };
}

describe("CLI parser and commands", () => {
  let tempDir: string;
  let ledgerPath: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), "codingcat-devrel-cli-"));
    ledgerPath = path.join(tempDir, "ledger.json");
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("parses positional commands, equals flags, boolean flags, and short flags", () => {
    const parsed = parseCliArgs([
      "log",
      "--title",
      "Cloudflare Workers MCP Post",
      "--program=gde,cloudflare",
      "--readers",
      "350",
      "--json",
    ]);
    expect(parsed.command).toBe("log");
    expect(parsed.flags.title).toBe("Cloudflare Workers MCP Post");
    expect(parsed.flags.program).toBe("gde,cloudflare");
    expect(parsed.flags.readers).toBe("350");
    expect(parsed.flags.json).toBe(true);

    const shortHelp = parseCliArgs(["-h"]);
    expect(shortHelp.flags.help).toBe(true);

    const shortVersion = parseCliArgs(["-v"]);
    expect(shortVersion.flags.version).toBe(true);
  });

  it("outputs clean help and version with zero em-dashes or en-dashes", async () => {
    const helpText = formatCliHelp();
    expect(FORBIDDEN_DASHES.test(helpText)).toBe(false);
    expect(/\s--\s/.test(helpText)).toBe(false);

    const helpRun = createCapturedIo();
    expect(await runCli(["--help"], helpRun.io)).toBe(0);
    const helpOut = helpRun.stdout.join("\n");
    expect(helpOut).toContain("codingcat-devrel");
    expect(helpOut).toContain("metrics");
    expect(helpOut).toContain("--min-age");
    expect(helpOut).toContain("--min-reach");
    expect(helpOut).toContain("--patch-metrics");

    const verRun = createCapturedIo();
    expect(await runCli(["-v"], verRun.io)).toBe(0);
    expect(verRun.stdout.join("\n").trim()).toBe("0.2.0");
    expect(SERVER_VERSION).toBe("0.2.0");
  });

  it("lists all registered adapters via CLI", async () => {
    const run = createCapturedIo();
    const code = await runCli(["adapters", "--json"], run.io);
    expect(code).toBe(0);
    const parsed = JSON.parse(run.stdout.join("\n")) as { adapters: Array<{ id: string }> };
    const ids = parsed.adapters.map((a) => a.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "gde",
        "aws-cb",
        "aws-heroes",
        "github-stars",
        "cloudflare",
        "microsoft-mvp",
        "sanity-ambassador",
        "generic",
      ])
    );
  });

  it("logs, deduplicates, lists, reports, exports, and dry-run submits via CLI", async () => {
    const log1 = createCapturedIo();
    expect(
      await runCli(
        [
          "log",
          "--data-file",
          ledgerPath,
          "--title",
          "Building Gemini MCP Servers with CodingCat.dev",
          "--url",
          "https://codingcat.dev/post/gemini-mcp/?utm_source=x",
          "--date",
          "2026-10-15",
          "--program",
          "gde,aws-cb",
          "--type",
          "content-creation",
          "--content-type",
          "Articles",
          "--readers",
          "500",
          "--tags",
          "Gemini,AI / ML",
          "--description",
          "Step by step Blog Post and Diagrams for Gemini MCP servers.",
          "--json",
        ],
        log1.io
      )
    ).toBe(0);
    const log1Data = JSON.parse(log1.stdout.join("\n")) as {
      duplicate: boolean;
      record: { id: string; programs: string[] };
    };
    expect(log1Data.duplicate).toBe(false);
    expect(log1Data.record.programs).toEqual(expect.arrayContaining(["gde", "aws-cb"]));

    // Second log with same canonical URL deduplicates and merges cloudflare program
    const log2 = createCapturedIo();
    expect(
      await runCli(
        [
          "log",
          "--data-file",
          ledgerPath,
          "--title",
          "Building Gemini MCP Servers with CodingCat.dev",
          "--url",
          "https://codingcat.dev/post/gemini-mcp",
          "--date",
          "2026-10-15",
          "--program",
          "cloudflare",
          "--json",
        ],
        log2.io
      )
    ).toBe(0);
    const log2Data = JSON.parse(log2.stdout.join("\n")) as {
      duplicate: boolean;
      record: { programs: string[] };
    };
    expect(log2Data.duplicate).toBe(true);
    expect(log2Data.record.programs).toEqual(
      expect.arrayContaining(["gde", "aws-cb", "cloudflare"])
    );

    // List filtered by program and quarter
    const listRun = createCapturedIo();
    expect(
      await runCli(
        ["list", "--data-file", ledgerPath, "--program", "gde", "--quarter", "2026-Q4", "--json"],
        listRun.io
      )
    ).toBe(0);
    const listData = JSON.parse(listRun.stdout.join("\n")) as { count: number };
    expect(listData.count).toBe(1);

    // Report
    const reportRun = createCapturedIo();
    expect(
      await runCli(["report", "--data-file", ledgerPath, "--quarter", "2026-Q4"], reportRun.io)
    ).toBe(0);
    expect(reportRun.stdout.join("\n")).toContain("Total Activities: 1");

    // Export CSV to disk
    const outFile = path.join(tempDir, "exports", "aws-cb.csv");
    const exportRun = createCapturedIo();
    expect(
      await runCli(
        [
          "export",
          "--data-file",
          ledgerPath,
          "--program",
          "aws-cb",
          "--format",
          "csv",
          "--out",
          outFile,
        ],
        exportRun.io
      )
    ).toBe(0);
    expect(existsSync(outFile)).toBe(true);
    const csvContent = readFileSync(outFile, "utf8");
    expect(csvContent).toContain("Building Gemini MCP Servers with CodingCat.dev");

    // Submit defaults to dry-run even without passing --dry-run
    const submitRun = createCapturedIo();
    expect(
      await runCli(["submit", "--data-file", ledgerPath, "--program", "gde", "--json"], submitRun.io)
    ).toBe(0);
    const submitData = JSON.parse(submitRun.stdout.join("\n")) as {
      dryRun: boolean;
      attempted: number;
      succeeded: number;
      draftsPortalUrl: string;
      skipped: unknown[];
    };
    expect(submitData.dryRun).toBe(true);
    expect(submitData.attempted).toBe(1);
    expect(submitData.succeeded).toBe(1);
    expect(submitData.draftsPortalUrl).toBe(ADVOCU_DRAFTS_URL);
    expect(Array.isArray(submitData.skipped)).toBe(true);

    // Non-JSON submit prints drafts portal reminder
    const submitTextRun = createCapturedIo();
    expect(
      await runCli(["submit", "--data-file", ledgerPath, "--program", "gde"], submitTextRun.io)
    ).toBe(0);
    expect(submitTextRun.stdout.join("\n")).toContain(ADVOCU_DRAFTS_URL);
  });

  it("runs CLI metrics --dry-run and enforces submit GDE maturity, reach, cross-post, and patch-metrics flags", async () => {
    const ledger = new ActivityLedger(ledgerPath);
    const today = new Date().toISOString().slice(0, 10);

    // Canonical CodingCat.dev post + DEV.to cross-post mirror for crosspost rollup
    const canonical = ledger.add({
      title: "Firebase AI Logic Deep Dive",
      url: "https://codingcat.dev/post/firebase-ai-logic",
      activityDate: "2026-10-10",
      programs: ["gde"],
      activityType: "content-creation",
      contentType: "Articles",
      description: "Comprehensive Firebase AI Logic tutorial built with CodingCat.dev examples.",
      metrics: { readers: 120 },
      source: "sanity",
      status: "logged",
    }).record;

    ledger.add({
      title: "Firebase AI Logic Deep Dive",
      url: "https://dev.to/codingcatdev/firebase-ai-logic",
      activityDate: "2026-10-12",
      programs: ["gde"],
      activityType: "content-creation",
      contentType: "Articles",
      description: "Original: https://codingcat.dev/post/firebase-ai-logic",
      metrics: { views: 85 },
      source: "devto",
      status: "logged",
    });

    // Maturing item (< 14 days old)
    ledger.add({
      title: "Brand New Gemini Release Guide",
      url: "https://codingcat.dev/post/new-gemini-release",
      activityDate: today,
      programs: ["gde"],
      activityType: "content-creation",
      contentType: "Articles",
      description: "Freshly published Gemini guide waiting 14 days for analytics to settle.",
      metrics: { readers: 240 },
      source: "sanity",
      status: "logged",
    });

    // Low-reach item (< 50 audience floor)
    ledger.add({
      title: "Short Firebase Tip Post",
      url: "https://codingcat.dev/post/short-firebase-tip",
      activityDate: "2026-10-01",
      programs: ["gde"],
      activityType: "content-creation",
      contentType: "Articles",
      description: "A short Firebase tip post below the 50 real audience threshold.",
      metrics: { readers: 18 },
      source: "sanity",
      status: "logged",
    });

    // Already-submitted item eligible for PATCH (>= 2x and >= +500)
    ledger.add({
      title: "Angular Signals Architecture Guide",
      url: "https://codingcat.dev/post/angular-signals-guide",
      activityDate: "2026-09-15",
      programs: ["gde"],
      activityType: "content-creation",
      contentType: "Articles",
      description: "Production Angular Signals guide with real metrics growth.",
      metrics: { readers: 1400 },
      lastAdvocuReportedReach: 400,
      externalIds: { advocu: "adv-999" },
      source: "sanity",
      status: "submitted",
    });

    // 1. CLI metrics --dry-run (safe preview, does not write)
    const metricsDryRun = createCapturedIo();
    expect(
      await runCli(
        ["metrics", "--data-file", ledgerPath, "--sources", "crosspost", "--days", "28", "--dry-run", "--json"],
        metricsDryRun.io
      )
    ).toBe(0);
    const metricsData = JSON.parse(metricsDryRun.stdout.join("\n")) as {
      dryRun: boolean;
      sourcesChecked: string[];
      crossPostsLinked: number;
    };
    expect(metricsData.dryRun).toBe(true);
    expect(metricsData.sourcesChecked).toEqual(["crosspost"]);
    expect(metricsData.crossPostsLinked).toBe(1);

    // Confirm dry-run did not mutate ledger
    expect(new ActivityLedger(ledgerPath).getById(canonical.id)?.metrics.crossPostViews).toBeUndefined();

    // 2. CLI metrics live crosspost rollup
    const metricsLive = createCapturedIo();
    expect(
      await runCli(
        ["metrics", "--data-file", ledgerPath, "--sources", "crosspost"],
        metricsLive.io
      )
    ).toBe(0);
    expect(metricsLive.stdout.join("\n")).toContain("[LIVE] Metrics sync:");
    expect(new ActivityLedger(ledgerPath).getById(canonical.id)?.metrics.crossPostViews).toBe(85);

    // 3. CLI submit default GDE gates (min-age 14, min-reach 50, skip cross-posts)
    const submitGated = createCapturedIo();
    expect(
      await runCli(["submit", "--data-file", ledgerPath, "--program", "gde", "--json"], submitGated.io)
    ).toBe(0);
    const gatedData = JSON.parse(submitGated.stdout.join("\n")) as {
      dryRun: boolean;
      attempted: number;
      skipped: Array<{ title: string; reason: string }>;
      draftsPortalUrl: string;
    };
    expect(gatedData.dryRun).toBe(true);
    expect(gatedData.attempted).toBe(1);
    expect(gatedData.skipped.length).toBe(3);
    expect(gatedData.draftsPortalUrl).toBe(ADVOCU_DRAFTS_URL);

    // 4. CLI submit with --include-maturing --min-reach 0 --include-cross-posts
    const submitRelaxed = createCapturedIo();
    expect(
      await runCli(
        [
          "submit",
          "--data-file",
          ledgerPath,
          "--program",
          "gde",
          "--include-maturing",
          "--min-reach",
          "0",
          "--include-cross-posts",
          "--json",
        ],
        submitRelaxed.io
      )
    ).toBe(0);
    const relaxedData = JSON.parse(submitRelaxed.stdout.join("\n")) as {
      dryRun: boolean;
      attempted: number;
      skipped: unknown[];
    };
    expect(relaxedData.dryRun).toBe(true);
    expect(relaxedData.attempted).toBe(4);
    expect(relaxedData.skipped.length).toBe(0);

    // 5. CLI submit --patch-metrics (dry-run default)
    const patchRun = createCapturedIo();
    expect(
      await runCli(
        ["submit", "--data-file", ledgerPath, "--program", "gde", "--patch-metrics", "--json"],
        patchRun.io
      )
    ).toBe(0);
    const patchData = JSON.parse(patchRun.stdout.join("\n")) as {
      dryRun: boolean;
      patchMetrics: boolean;
      attempted: number;
      succeeded: number;
      results: Array<{ remoteId?: string }>;
    };
    expect(patchData.dryRun).toBe(true);
    expect(patchData.patchMetrics).toBe(true);
    expect(patchData.attempted).toBe(1);
    expect(patchData.succeeded).toBe(1);
    expect(patchData.results[0]?.remoteId).toBe("adv-999");
  });

  it("returns exit code 1 for unknown command", async () => {
    const run = createCapturedIo();
    expect(await runCli(["nonexistent-cmd"], run.io)).toBe(1);
    expect(run.stderr.join("\n")).toContain("Unknown command");
  });
});

describe("MCP server registration, UI resource, and tool calls", () => {
  let tempDir: string;
  let ledgerPath: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), "codingcat-devrel-mcp-"));
    ledgerPath = path.join(tempDir, "ledger.json");
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("registers all 8 short snake_case tool names, Antigravity UI metadata, and MCP App HTML resource", async () => {
    const server = createDevRelMcpServer({ dataFile: ledgerPath });
    const client = new Client({ name: "vitest-client", version: "0.2.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const { tools } = await client.listTools();
      const toolNames = tools.map((t) => t.name);
      expect(REGISTERED_TOOL_NAMES).toHaveLength(8);
      expect(tools).toHaveLength(8);
      expect(toolNames).toEqual(expect.arrayContaining([...REGISTERED_TOOL_NAMES]));
      expect(toolNames).toContain("sync_metrics");

      for (const tool of tools) {
        expect(tool.name).toMatch(/^[a-z0-9_]{1,24}$/);
        const namespaced = `codingcat-devrel_devrel_${tool.name}`;
        expect(namespaced.length).toBeLessThanOrEqual(64);
      }

      const hubTool = tools.find((t) => t.name === "open_devrel_hub");
      expect(hubTool).toBeDefined();
      const meta = hubTool?._meta as Record<string, unknown> | undefined;
      expect((meta?.ui as Record<string, unknown>)?.resourceUri).toBe(APP_RESOURCE_URI);
      const agyUi = meta?.["com.google.antigravity/ui"] as {
        entrypoints?: Array<{ type: string; title: string }>;
      };
      expect(agyUi?.entrypoints).toEqual(
        expect.arrayContaining([
          { type: "aux_pane", title: "CodingCat DevRel" },
          { type: "global", title: "CodingCat DevRel" },
        ])
      );

      // Verify MCP App resource metadata and content
      const { resources } = await client.listResources();
      const uiRes = resources.find((r) => r.uri === APP_RESOURCE_URI);
      expect(uiRes).toBeDefined();
      expect(uiRes?.mimeType).toBe(APP_RESOURCE_MIME_TYPE);

      const readRes = await client.readResource({ uri: APP_RESOURCE_URI });
      const firstContent = readRes.contents[0];
      expect(firstContent).toBeDefined();
      expect(firstContent?.mimeType).toBe(APP_RESOURCE_MIME_TYPE);
      const htmlText = firstContent && "text" in firstContent ? firstContent.text : "";
      expect(htmlText).toContain("CodingCat.dev DevRel Hub");
      expect(FORBIDDEN_YELLOWS.test(htmlText)).toBe(false);
      expect(FORBIDDEN_DASHES.test(htmlText)).toBe(false);

      // open_devrel_hub works with empty args {}
      const hubResult = await client.callTool({ name: "open_devrel_hub", arguments: {} });
      expect(hubResult.isError).not.toBe(true);
      const hubSc = hubResult.structuredContent as Record<string, unknown>;
      expect(Array.isArray(hubSc.activities)).toBe(true);
      expect(Array.isArray(hubSc.adapters)).toBe(true);

      // log_activity -> list_activities -> export_report -> submit_advocu (dryRun default)
      const logResult = await client.callTool({
        name: "log_activity",
        arguments: {
          title: "Firebase AI Logic Podcast Episode",
          url: "https://codingcat.dev/podcast/firebase-ai-logic",
          activityDate: "2026-11-02",
          programs: ["gde", "cloudflare"],
          activityType: "content-creation",
          contentType: "Podcasts",
          metrics: { views: 1200 },
          tags: ["Firebase", "Gemini"],
        },
      });
      expect(logResult.isError).not.toBe(true);

      const listResult = await client.callTool({
        name: "list_activities",
        arguments: { program: "gde" },
      });
      const listSc = listResult.structuredContent as { count: number };
      expect(listSc.count).toBe(1);

      const exportResult = await client.callTool({
        name: "export_report",
        arguments: { program: "cloudflare", format: "markdown" },
      });
      expect(exportResult.isError).not.toBe(true);
      const exportSc = exportResult.structuredContent as { count: number; content: string };
      expect(exportSc.count).toBe(1);
      expect(exportSc.content).toContain("Firebase AI Logic Podcast Episode");

      const submitResult = await client.callTool({
        name: "submit_advocu",
        arguments: {},
      });
      expect(submitResult.isError).not.toBe(true);
      const submitSc = submitResult.structuredContent as {
        dryRun: boolean;
        attempted: number;
        draftsPortalUrl: string;
        skipped: unknown[];
      };
      expect(submitSc.dryRun).toBe(true);
      expect(submitSc.attempted).toBe(1);
      expect(submitSc.draftsPortalUrl).toBe(ADVOCU_DRAFTS_URL);
      const submitText = ((submitResult.content as Array<{ text?: string }>) ?? [])
        .map((c) => c.text ?? "")
        .join("\n");
      expect(submitText).toContain(ADVOCU_DRAFTS_URL);

      // Test sync_metrics tool (defaults strictly to dryRun=true)
      const metricsResult = await client.callTool({
        name: "sync_metrics",
        arguments: { sources: ["crosspost"], days: 28 },
      });
      expect(metricsResult.isError).not.toBe(true);
      const metricsSc = metricsResult.structuredContent as {
        dryRun: boolean;
        sourcesChecked: string[];
      };
      expect(metricsSc.dryRun).toBe(true);
      expect(metricsSc.sourcesChecked).toEqual(["crosspost"]);

      // Test submit_advocu 14-day maturity gate & 50-reach floor gate
      const today = new Date().toISOString().slice(0, 10);
      await client.callTool({
        name: "log_activity",
        arguments: {
          title: "Fresh Gemini Studio Walkthrough",
          url: "https://codingcat.dev/post/fresh-gemini-studio",
          activityDate: today,
          programs: ["gde"],
          activityType: "content-creation",
          contentType: "Articles",
          metrics: { readers: 300 },
          tags: ["AI - Gemini"],
        },
      });
      await client.callTool({
        name: "log_activity",
        arguments: {
          title: "Tiny Firebase Note Below Floor",
          url: "https://codingcat.dev/post/tiny-firebase-note",
          activityDate: "2026-10-05",
          programs: ["gde"],
          activityType: "content-creation",
          contentType: "Articles",
          metrics: { readers: 12 },
          tags: ["Firebase"],
        },
      });

      const gatedSubmit = await client.callTool({
        name: "submit_advocu",
        arguments: {},
      });
      expect(gatedSubmit.isError).not.toBe(true);
      const gatedSc = gatedSubmit.structuredContent as {
        dryRun: boolean;
        attempted: number;
        skipped: Array<{ title: string; reason: string }>;
        draftsPortalUrl: string;
      };
      expect(gatedSc.dryRun).toBe(true);
      expect(gatedSc.attempted).toBe(1);
      expect(gatedSc.skipped).toHaveLength(2);
      expect(gatedSc.skipped.some((s) => s.reason.includes("14 days"))).toBe(true);
      expect(gatedSc.skipped.some((s) => s.reason.includes("50"))).toBe(true);
      expect(gatedSc.draftsPortalUrl).toBe(ADVOCU_DRAFTS_URL);

      const gatedText = ((gatedSubmit.content as Array<{ text?: string }>) ?? [])
        .map((c) => c.text ?? "")
        .join("\n");
      expect(gatedText).toContain("Skipped 2");
      expect(gatedText).toContain(ADVOCU_DRAFTS_URL);

      // Test patchMetrics preview on already-submitted activity with >= 2x and >= +500 reach growth
      const ledgerForPatch = new ActivityLedger(ledgerPath);
      ledgerForPatch.add({
        title: "Cloudflare Workers MCP Production Guide",
        url: "https://codingcat.dev/post/cf-workers-mcp-prod",
        activityDate: "2026-09-01",
        programs: ["gde"],
        activityType: "content-creation",
        contentType: "Articles",
        description: "Production guide for running MCP servers on Cloudflare Workers with CodingCat.dev.",
        metrics: { readers: 1500 },
        lastAdvocuReportedReach: 300,
        externalIds: { advocu: "adv-mcp-123" },
        source: "sanity",
        status: "submitted",
      });
      const patchSubmit = await client.callTool({
        name: "submit_advocu",
        arguments: { patchMetrics: true },
      });
      expect(patchSubmit.isError).not.toBe(true);
      const patchSc = patchSubmit.structuredContent as {
        dryRun: boolean;
        patchMetrics: boolean;
        attempted: number;
        succeeded: number;
        draftsPortalUrl: string;
      };
      expect(patchSc.dryRun).toBe(true);
      expect(patchSc.patchMetrics).toBe(true);
      expect(patchSc.attempted).toBe(1);
      expect(patchSc.succeeded).toBe(1);
      expect(patchSc.draftsPortalUrl).toBe(ADVOCU_DRAFTS_URL);

      // Include maturing & lower reach floor overrides work while staying dryRun=true
      const overrideSubmit = await client.callTool({
        name: "submit_advocu",
        arguments: { includeMaturing: true, minReach: 0 },
      });
      const overrideSc = overrideSubmit.structuredContent as {
        dryRun: boolean;
        attempted: number;
        skipped: unknown[];
      };
      expect(overrideSc.dryRun).toBe(true);
      expect(overrideSc.attempted).toBe(3);
      expect(overrideSc.skipped).toHaveLength(0);

      const syncResult = await client.callTool({
        name: "sync_sources",
        arguments: { sources: ["devto"] },
      });
      expect(syncResult.isError).not.toBe(true);
      const syncSc = syncResult.structuredContent as { dryRun: boolean };
      expect(syncSc.dryRun).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe("Live stdio JSON-RPC smoke test", () => {
  let tempDir: string;
  let ledgerPath: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), "codingcat-devrel-stdio-"));
    ledgerPath = path.join(tempDir, "ledger.json");
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("handles initialize, tools/list, resources/read, and tools/call over real stdio", async () => {
    expect(existsSync(DIST_CLI_PATH)).toBe(true);

    const child = spawn(process.execPath, [DIST_CLI_PATH, "mcp", "--data-file", ledgerPath], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, ADVOCU_ACCESS_TOKEN: "" },
    });

    const pending = new Map<number, (msg: Record<string, unknown>) => void>();
    let buffer = "";

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const msg = JSON.parse(trimmed) as Record<string, unknown>;
        if (typeof msg.id === "number") {
          const resolver = pending.get(msg.id);
          if (resolver) {
            pending.delete(msg.id);
            resolver(msg);
          }
        }
      }
    });

    const rpc = (id: number, method: string, params: Record<string, unknown> = {}) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Timeout waiting for JSON-RPC response to ${method} (id=${id})`));
        }, 8000);
        pending.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });

    try {
      const initRes = await rpc(1, "initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "stdio-smoke", version: "0.2.0" },
      });
      expect(initRes.error).toBeUndefined();
      const serverInfo = (initRes.result as { serverInfo?: { version?: string } })?.serverInfo;
      expect(serverInfo?.version).toBe("0.2.0");

      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} })}\n`
      );

      const toolsRes = await rpc(2, "tools/list", {});
      const toolsList = (toolsRes.result as { tools: Array<{ name: string }> }).tools;
      expect(toolsList).toHaveLength(8);
      expect(toolsList.map((t) => t.name)).toEqual(
        expect.arrayContaining([
          "open_devrel_hub",
          "list_adapters",
          "log_activity",
          "sync_sources",
          "sync_metrics",
          "export_report",
          "submit_advocu",
          "list_activities",
        ])
      );

      const resRead = await rpc(7, "resources/read", { uri: APP_RESOURCE_URI });
      const resContents = (resRead.result as { contents: Array<{ mimeType: string; text: string }> })
        .contents;
      expect(resContents[0]?.mimeType).toBe(APP_RESOURCE_MIME_TYPE);
      expect(resContents[0]?.text).toContain("CodingCat.dev DevRel Hub");
      expect(resContents[0]?.text).toContain("Refresh Metrics");
      expect(resContents[0]?.text).not.toContain("<!-- __APP_BUNDLE__ -->");
      expect(FORBIDDEN_YELLOWS.test(resContents[0]?.text ?? "")).toBe(false);
      expect(FORBIDDEN_DASHES.test(resContents[0]?.text ?? "")).toBe(false);

      const adaptersRes = await rpc(3, "tools/call", {
        name: "list_adapters",
        arguments: {},
      });
      const adaptersSc = (adaptersRes.result as { structuredContent: { adapters: unknown[] } })
        .structuredContent;
      expect(adaptersSc.adapters.length).toBeGreaterThanOrEqual(8);

      const logRes = await rpc(4, "tools/call", {
        name: "log_activity",
        arguments: {
          title: "Cloudflare D1 Course Lesson",
          url: "https://codingcat.dev/course/cloudflare-d1",
          activityDate: "2026-10-20",
          programs: ["gde", "cloudflare"],
          activityType: "content-creation",
          contentType: "Courses",
          metrics: { readers: 800 },
        },
      });
      expect((logRes.result as { isError?: boolean }).isError).not.toBe(true);

      const exportRes = await rpc(5, "tools/call", {
        name: "export_report",
        arguments: { program: "cloudflare", format: "json" },
      });
      const exportSc = (exportRes.result as { structuredContent: { count: number } })
        .structuredContent;
      expect(exportSc.count).toBe(1);

      const submitRes = await rpc(6, "tools/call", {
        name: "submit_advocu",
        arguments: {},
      });
      const submitSc = (submitRes.result as { structuredContent: { dryRun: boolean; attempted: number } })
        .structuredContent;
      expect(submitSc.dryRun).toBe(true);
      expect(submitSc.attempted).toBe(1);
    } finally {
      child.kill();
    }
  }, 15000);
});
