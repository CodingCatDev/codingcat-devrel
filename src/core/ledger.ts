import crypto from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ActivityInputSchema,
  ActivityRecordSchema,
  LedgerFileSchema,
  type ActivityFilter,
  type ActivityInput,
  type ActivityRecord,
  type ActivityStatus,
  type LedgerFile,
  type ReportSummary,
} from "./types.js";

export const DEFAULT_LEDGER_PATH = path.join(os.homedir(), ".codingcat-devrel", "ledger.json");

const TRACKING_QUERY_PARAMS = new Set(["ref", "fbclid"]);

function expandHome(inputPath: string): string {
  if (inputPath === "~") {
    return os.homedir();
  }
  if (inputPath.startsWith("~/") || inputPath.startsWith("~\\")) {
    return path.join(os.homedir(), inputPath.slice(2));
  }
  return inputPath;
}

export function resolveLedgerPath(cliDataFile?: string): string {
  const fromCli = cliDataFile?.trim();
  if (fromCli) {
    return path.resolve(expandHome(fromCli));
  }
  const fromEnv = process.env.CODINGCAT_DEVREL_DATA_FILE?.trim();
  if (fromEnv) {
    return path.resolve(expandHome(fromEnv));
  }
  return DEFAULT_LEDGER_PATH;
}

export function normalizeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return "";
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed.replace(/\/+$/, "");
  }

  const host = parsed.hostname.toLowerCase();

  // Normalize youtu.be/<id> links to canonical https://www.youtube.com/watch?v=<id>
  if (host === "youtu.be" || host === "www.youtu.be") {
    const videoId = parsed.pathname.replace(/^\/+|\/+$/g, "").split("/")[0];
    if (videoId) {
      const normalized = new URL("https://www.youtube.com/watch");
      normalized.searchParams.set("v", videoId);
      for (const [key, value] of parsed.searchParams.entries()) {
        const lowerKey = key.toLowerCase();
        if (lowerKey === "v" || lowerKey.startsWith("utm_") || TRACKING_QUERY_PARAMS.has(lowerKey)) {
          continue;
        }
        normalized.searchParams.set(key, value);
      }
      return normalized.toString();
    }
  }

  // Normalize mobile YouTube host to www.youtube.com
  if (host === "m.youtube.com" || host === "youtube.com") {
    parsed.hostname = "www.youtube.com";
  } else {
    parsed.hostname = host;
  }

  // Strip tracking query parameters and sort remaining keys for stable matching
  const keptParams: Array<[string, string]> = [];
  for (const [key, value] of parsed.searchParams.entries()) {
    const lowerKey = key.toLowerCase();
    if (lowerKey.startsWith("utm_") || TRACKING_QUERY_PARAMS.has(lowerKey)) {
      continue;
    }
    keptParams.push([key, value]);
  }
  keptParams.sort(([a], [b]) => a.localeCompare(b));

  parsed.search = "";
  for (const [key, value] of keptParams) {
    parsed.searchParams.append(key, value);
  }

  // Strip trailing slashes from path
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  parsed.pathname = cleanPath || "/";

  let result = parsed.toString();
  if (parsed.pathname === "/" && !parsed.search && !parsed.hash && result.endsWith("/")) {
    result = result.slice(0, -1);
  }
  return result;
}

export function getQuarter(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})/.exec(dateStr.trim());
  if (match) {
    const year = match[1];
    const month = Number.parseInt(match[2] ?? "1", 10);
    if (month >= 1 && month <= 12) {
      const quarter = Math.ceil(month / 3);
      return `${year}-Q${quarter}`;
    }
  }

  const parsed = new Date(dateStr);
  if (!Number.isNaN(parsed.getTime())) {
    const year = parsed.getUTCFullYear();
    const quarter = Math.ceil((parsed.getUTCMonth() + 1) / 3);
    return `${year}-Q${quarter}`;
  }

  return "unknown";
}

export function getActivityReach(activity: ActivityRecord): number {
  const m = activity.metrics;
  return (
    (m.readers ?? 0) +
    (m.views ?? 0) +
    (m.crossPostViews ?? 0) +
    (m.attendees ?? 0) +
    (m.impact ?? 0) +
    (m.stars ?? 0)
  );
}

export function summarizeActivities(activities: ActivityRecord[]): ReportSummary {
  const byProgram: Record<string, number> = {};
  const byType: Record<string, number> = {};
  const byContentType: Record<string, number> = {};
  const byQuarter: Record<string, { count: number; reach: number }> = {};

  let totalReach = 0;
  let minDate: string | undefined;
  let maxDate: string | undefined;

  for (const activity of activities) {
    const reach = getActivityReach(activity);
    totalReach += reach;

    for (const program of activity.programs) {
      byProgram[program] = (byProgram[program] ?? 0) + 1;
    }

    byType[activity.activityType] = (byType[activity.activityType] ?? 0) + 1;

    const contentKey = activity.contentType ?? "Other";
    byContentType[contentKey] = (byContentType[contentKey] ?? 0) + 1;

    const quarter = getQuarter(activity.activityDate);
    const quarterBucket = byQuarter[quarter] ?? { count: 0, reach: 0 };
    quarterBucket.count += 1;
    quarterBucket.reach += reach;
    byQuarter[quarter] = quarterBucket;

    if (!minDate || activity.activityDate < minDate) {
      minDate = activity.activityDate;
    }
    if (!maxDate || activity.activityDate > maxDate) {
      maxDate = activity.activityDate;
    }
  }

  const dateRange: { from?: string; to?: string } = {};
  if (minDate) {
    dateRange.from = minDate;
  }
  if (maxDate) {
    dateRange.to = maxDate;
  }

  return {
    totalActivities: activities.length,
    totalReach,
    byProgram,
    byType,
    byContentType,
    byQuarter,
    dateRange,
  };
}

function mergeUniqueStrings(existing: string[], incoming: string[]): string[] {
  const seen = new Set(existing);
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item)) {
      seen.add(item);
      merged.push(item);
    }
  }
  return merged;
}

export type ActivityPatch = Partial<ActivityInput> & {
  status?: ActivityStatus;
  externalIds?: Record<string, string>;
};

export class ActivityLedger {
  readonly filePath: string;

  constructor(filePath?: string) {
    this.filePath = resolveLedgerPath(filePath);
  }

  load(): LedgerFile {
    if (!existsSync(this.filePath)) {
      return {
        version: 1,
        updatedAt: new Date().toISOString(),
        activities: [],
      };
    }

    const raw = readFileSync(this.filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    return LedgerFileSchema.parse(parsed);
  }

  private save(ledger: LedgerFile): void {
    const validated = LedgerFileSchema.parse(ledger);
    const dir = path.dirname(this.filePath);
    mkdirSync(dir, { recursive: true });

    const tmpPath = path.join(
      dir,
      `.${path.basename(this.filePath)}.${process.pid}.${crypto.randomUUID()}.tmp`
    );
    const serialized = `${JSON.stringify(validated, null, 2)}\n`;

    try {
      writeFileSync(tmpPath, serialized, "utf8");
      renameSync(tmpPath, this.filePath);
    } catch (error) {
      if (existsSync(tmpPath)) {
        try {
          unlinkSync(tmpPath);
        } catch {
          // Ignore cleanup errors when rethrowing primary write failure.
        }
      }
      throw error;
    }
  }

  list(filter?: ActivityFilter): ActivityRecord[] {
    const ledger = this.load();
    let items = [...ledger.activities];

    if (filter?.program) {
      const targetProgram = filter.program.toLowerCase();
      items = items.filter((item) =>
        item.programs.some((program) => program.toLowerCase() === targetProgram)
      );
    }

    if (filter?.activityType) {
      items = items.filter((item) => item.activityType === filter.activityType);
    }

    if (filter?.source) {
      items = items.filter((item) => item.source === filter.source);
    }

    if (filter?.status) {
      items = items.filter((item) => item.status === filter.status);
    }

    if (filter?.from) {
      const from = filter.from;
      items = items.filter((item) => item.activityDate >= from);
    }

    if (filter?.to) {
      const to = filter.to;
      items = items.filter((item) => item.activityDate <= to);
    }

    if (filter?.quarter) {
      const targetQuarter = filter.quarter.trim().toUpperCase();
      items = items.filter((item) => getQuarter(item.activityDate).toUpperCase() === targetQuarter);
    }

    if (filter?.query) {
      const needle = filter.query.trim().toLowerCase();
      if (needle) {
        items = items.filter((item) => {
          const haystack = [
            item.title,
            item.description,
            item.url ?? "",
            item.activityType,
            item.contentType ?? "",
            ...item.programs,
            ...item.tags,
          ]
            .join(" ")
            .toLowerCase();
          return haystack.includes(needle);
        });
      }
    }

    items.sort((a, b) => {
      const dateCmp = b.activityDate.localeCompare(a.activityDate);
      if (dateCmp !== 0) {
        return dateCmp;
      }
      return b.createdAt.localeCompare(a.createdAt);
    });

    if (filter?.limit !== undefined && filter.limit >= 0) {
      return items.slice(0, filter.limit);
    }

    return items;
  }

  getById(id: string): ActivityRecord | undefined {
    const ledger = this.load();
    return ledger.activities.find((item) => item.id === id);
  }

  findByUrl(url: string): ActivityRecord | undefined {
    const canonical = normalizeUrl(url);
    if (!canonical) {
      return undefined;
    }
    const ledger = this.load();
    return ledger.activities.find((item) => {
      const existingCanonical = item.canonicalUrl ?? (item.url ? normalizeUrl(item.url) : "");
      return existingCanonical === canonical;
    });
  }

  add(input: ActivityInput): { record: ActivityRecord; duplicate: boolean } {
    const parsed = ActivityInputSchema.parse(input);
    const canonicalUrl = parsed.url ? normalizeUrl(parsed.url) : undefined;
    const now = new Date().toISOString();
    const ledger = this.load();

    if (canonicalUrl) {
      const existingIndex = ledger.activities.findIndex((item) => {
        const existingCanonical = item.canonicalUrl ?? (item.url ? normalizeUrl(item.url) : "");
        return existingCanonical === canonicalUrl;
      });

      if (existingIndex !== -1) {
        const existing = ledger.activities[existingIndex]!;
        const mergedPrograms = mergeUniqueStrings(existing.programs, parsed.programs);
        const mergedTags = mergeUniqueStrings(existing.tags, parsed.tags ?? []);
        const mergedExternalIds = {
          ...existing.externalIds,
          ...(parsed.externalIds ?? {}),
        };

        const mergedRecord = ActivityRecordSchema.parse({
          ...existing,
          canonicalUrl,
          programs: mergedPrograms,
          tags: mergedTags,
          externalIds: mergedExternalIds,
          canonicalParentId: existing.canonicalParentId ?? parsed.canonicalParentId,
          isCrossPost: existing.isCrossPost || Boolean(parsed.isCrossPost),
          gdeCategory: existing.gdeCategory ?? parsed.gdeCategory,
          lastAdvocuReportedReach:
            existing.lastAdvocuReportedReach ?? parsed.lastAdvocuReportedReach,
          updatedAt: now,
        });

        ledger.activities[existingIndex] = mergedRecord;
        ledger.updatedAt = now;
        this.save(ledger);
        return { record: mergedRecord, duplicate: true };
      }
    }

    const record = ActivityRecordSchema.parse({
      ...parsed,
      id: parsed.id ?? crypto.randomUUID(),
      canonicalUrl,
      description: parsed.description ?? "",
      tags: parsed.tags ?? [],
      metrics: parsed.metrics ?? {},
      metricsHistory: parsed.metricsHistory ?? [],
      canonicalParentId: parsed.canonicalParentId,
      isCrossPost: parsed.isCrossPost ?? false,
      gdeCategory: parsed.gdeCategory,
      lastAdvocuReportedReach: parsed.lastAdvocuReportedReach,
      source: parsed.source ?? "manual",
      status: parsed.status ?? "logged",
      private: parsed.private ?? false,
      externalIds: parsed.externalIds ?? {},
      createdAt: now,
      updatedAt: now,
    });

    ledger.activities.push(record);
    ledger.updatedAt = now;
    this.save(ledger);

    return { record, duplicate: false };
  }

  update(id: string, patch: ActivityPatch): ActivityRecord | undefined {
    const ledger = this.load();
    const index = ledger.activities.findIndex((item) => item.id === id);
    if (index === -1) {
      return undefined;
    }

    const existing = ledger.activities[index]!;
    const now = new Date().toISOString();
    const nextUrl = patch.url !== undefined ? patch.url : existing.url;
    const nextCanonicalUrl = nextUrl ? normalizeUrl(nextUrl) : undefined;

    const updated = ActivityRecordSchema.parse({
      ...existing,
      ...patch,
      id: existing.id,
      url: nextUrl,
      canonicalUrl: nextCanonicalUrl,
      metrics: patch.metrics ? { ...existing.metrics, ...patch.metrics } : existing.metrics,
      externalIds: patch.externalIds
        ? { ...existing.externalIds, ...patch.externalIds }
        : existing.externalIds,
      createdAt: existing.createdAt,
      updatedAt: now,
    });

    ledger.activities[index] = updated;
    ledger.updatedAt = now;
    this.save(ledger);

    return updated;
  }

  remove(id: string): boolean {
    const ledger = this.load();
    const nextActivities = ledger.activities.filter((item) => item.id !== id);
    if (nextActivities.length === ledger.activities.length) {
      return false;
    }

    ledger.activities = nextActivities;
    ledger.updatedAt = new Date().toISOString();
    this.save(ledger);
    return true;
  }

  summarize(filter?: ActivityFilter): ReportSummary {
    const activities = this.list(filter);
    return summarizeActivities(activities);
  }
}
