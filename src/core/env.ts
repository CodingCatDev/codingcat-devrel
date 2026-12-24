import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const PLACEHOLDER_PREFIX = "REPLACE_WITH_";

function isUnsetOrPlaceholder(value: string | undefined): boolean {
  if (!value) {
    return true;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 || trimmed.startsWith(PLACEHOLDER_PREFIX);
}

function parseEnvValue(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === "\"" && last === "\"") || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1);
    }
  }
  const commentIndex = trimmed.indexOf(" #");
  if (commentIndex !== -1) {
    return trimmed.slice(0, commentIndex).trim();
  }
  return trimmed;
}

function parseEnvFile(filePath: string): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  const raw = readFileSync(filePath, "utf8");

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }

    const key = trimmed.slice(0, eqIndex).trim().replace(/^export\s+/, "");
    if (!key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue;
    }

    const value = parseEnvValue(trimmed.slice(eqIndex + 1));
    entries.push([key, value]);
  }

  return entries;
}

/**
 * Loads environment variable defaults from local .env files without
 * overwriting existing non-placeholder process.env values and without
 * logging or printing any secret values.
 */
export function loadEnvDefaults(extraPaths: string[] = []): void {
  const candidatePaths = [
    ...extraPaths,
    path.join(process.cwd(), ".env"),
    path.join(os.homedir(), ".codingcat-devrel", ".env"),
    "/home/alex/codingcat-social-agent/.env",
  ];

  const visited = new Set<string>();

  for (const candidate of candidatePaths) {
    const resolved = path.resolve(candidate);
    if (visited.has(resolved)) {
      continue;
    }
    visited.add(resolved);

    if (!existsSync(resolved)) {
      continue;
    }

    try {
      const entries = parseEnvFile(resolved);
      for (const [key, value] of entries) {
        if (isUnsetOrPlaceholder(value)) {
          continue;
        }
        if (isUnsetOrPlaceholder(process.env[key])) {
          process.env[key] = value;
        }
      }
    } catch {
      // Silently ignore unreadable .env files to avoid exposing paths or values.
    }
  }
}
