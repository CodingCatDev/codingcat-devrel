import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { formatCliHelp, parseCliArgs, runCli, type CliIo } from "../src/cli/index.js";
import {
  APP_RESOURCE_MIME_TYPE,
  APP_RESOURCE_URI,
  createDevRelMcpServer,
  REGISTERED_TOOL_NAMES,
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
    expect(helpRun.stdout.join("\n")).toContain("codingcat-devrel");

    const verRun = createCapturedIo();
    expect(await runCli(["-v"], verRun.io)).toBe(0);
    expect(verRun.stdout.join("\n").trim()).toBe("0.1.1");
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
    };
    expect(submitData.dryRun).toBe(true);
    expect(submitData.attempted).toBe(1);
    expect(submitData.succeeded).toBe(1);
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

  it("registers short snake_case tool names, Antigravity UI metadata, and MCP App HTML resource", async () => {
    const server = createDevRelMcpServer({ dataFile: ledgerPath });
    const client = new Client({ name: "vitest-client", version: "0.1.1" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const { tools } = await client.listTools();
      const toolNames = tools.map((t) => t.name);
      expect(toolNames).toEqual(expect.arrayContaining([...REGISTERED_TOOL_NAMES]));

      for (const tool of tools) {
        expect(tool.name).toMatch(/^[a-zA-Z0-9_-]{1,24}$/);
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
      const submitSc = submitResult.structuredContent as { dryRun: boolean; attempted: number };
      expect(submitSc.dryRun).toBe(true);
      expect(submitSc.attempted).toBe(1);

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
        clientInfo: { name: "stdio-smoke", version: "0.1.1" },
      });
      expect(initRes.error).toBeUndefined();

      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} })}\n`
      );

      const toolsRes = await rpc(2, "tools/list", {});
      const toolsList = (toolsRes.result as { tools: Array<{ name: string }> }).tools;
      expect(toolsList.map((t) => t.name)).toEqual(
        expect.arrayContaining(["open_devrel_hub", "list_adapters", "log_activity", "export_report", "submit_advocu"])
      );

      const resRead = await rpc(7, "resources/read", { uri: APP_RESOURCE_URI });
      const resContents = (resRead.result as { contents: Array<{ mimeType: string; text: string }> })
        .contents;
      expect(resContents[0]?.mimeType).toBe(APP_RESOURCE_MIME_TYPE);
      expect(resContents[0]?.text).toContain("CodingCat.dev DevRel Hub");
      expect(resContents[0]?.text).not.toContain("<!-- __APP_BUNDLE__ -->");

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
