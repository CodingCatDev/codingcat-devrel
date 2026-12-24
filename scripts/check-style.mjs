#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const IGNORE_DIRS = new Set(["node_modules", ".git", "dist", "coverage"]);
const TEXT_EXTS = new Set([".ts", ".tsx", ".js", ".mjs", ".json", ".md", ".html", ".css", ".yml", ".yaml"]);

const FORBIDDEN_DASHES = /[\u2014\u2013]/g;
const PROSE_DOUBLE_HYPHEN = /\s--\s/g;
const FORBIDDEN_YELLOWS = /#(fef08a|facc15|fde047|eab308|fbbf24|f59e0b|fffbeb|fef9c3)/gi;

const violations = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (IGNORE_DIRS.has(entry)) continue;
    const fullPath = path.join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      walk(fullPath);
      continue;
    }
    if (!TEXT_EXTS.has(path.extname(entry))) continue;
    if (fullPath === fileURLToPath(import.meta.url)) continue;

    const rel = path.relative(rootDir, fullPath);
    const content = readFileSync(fullPath, "utf8");
    const lines = content.split(/\r?\n/);

    lines.forEach((line, idx) => {
      if (FORBIDDEN_DASHES.test(line)) {
        violations.push(`${rel}:${idx + 1} contains em-dash or en-dash`);
      }
      FORBIDDEN_DASHES.lastIndex = 0;

      if (PROSE_DOUBLE_HYPHEN.test(line)) {
        violations.push(`${rel}:${idx + 1} contains prose double-hyphen (" -- ")`);
      }
      PROSE_DOUBLE_HYPHEN.lastIndex = 0;

      if (FORBIDDEN_YELLOWS.test(line)) {
        violations.push(`${rel}:${idx + 1} contains forbidden yellow hex code`);
      }
      FORBIDDEN_YELLOWS.lastIndex = 0;
    });
  }
}

walk(rootDir);

if (violations.length > 0) {
  console.error("Style check failed:");
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

console.log("[codingcat-devrel] Style check passed (zero em-dashes, en-dashes, prose double-hyphens, or yellow hex codes).");
