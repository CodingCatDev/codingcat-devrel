import { mapToAdvocuTags } from "../adapters/advocu.js";
import { inferPrograms } from "../adapters/utils.js";
import { ActivityLedger } from "./ledger.js";
import { extractOriginalCanonicalUrl } from "./metrics.js";
import type { ActivityInput, ActivityRecord, ContentType } from "./types.js";

export type DiscoverySource = "sanity" | "youtube" | "devto" | "hashnode" | "github";

export const ALL_DISCOVERY_SOURCES: readonly DiscoverySource[] = [
  "sanity",
  "youtube",
  "devto",
  "hashnode",
  "github",
];

export const DEFAULT_SANITY_PROJECT_ID = "hfh83o0w";
export const DEFAULT_SANITY_DATASET = "production";
export const DEFAULT_YOUTUBE_CHANNEL_ID = "UCnKZ8gEb78zXKMi1ns-IQ2g";

export interface DiscoverOptions {
  sources?: DiscoverySource[];
  since?: string;
  sanityProjectId?: string;
  sanityDataset?: string;
  youtubeApiKey?: string;
  youtubeChannelId?: string;
  devtoUsername?: string;
  hashnodeHost?: string;
  githubUsername?: string;
  githubToken?: string;
  program?: string;
  maxResults?: number;
  fetchImpl?: typeof fetch;
}

export interface DiscoverResult {
  sourcesChecked: DiscoverySource[];
  sourcesSkipped: Array<{ source: DiscoverySource; reason: string }>;
  errors: Array<{ source: DiscoverySource; message: string }>;
  items: ActivityInput[];
}

export interface SyncSourcesOptions extends DiscoverOptions {
  dryRun?: boolean;
}

export interface SyncSourcesResult {
  discovery: DiscoverResult;
  dryRun: boolean;
  added: ActivityRecord[];
  duplicates: ActivityRecord[];
  wouldAdd: ActivityInput[];
  wouldDuplicate: ActivityInput[];
}

function isConfiguredSecret(value: string | undefined): boolean {
  if (!value) {
    return false;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 && !trimmed.startsWith("REPLACE_WITH_");
}

function normalizeDatePrefix(raw: string | undefined): string {
  if (raw) {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(raw.trim());
    if (match?.[1]) {
      return match[1];
    }
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10);
    }
  }
  return new Date().toISOString().slice(0, 10);
}

const NON_GOOGLE_COMPETITOR_PATTERN =
  /\b(anthropic'?s?\s+s-1|gpt-?\d|openai|claude\s+\d|php2shell)\b/i;

const GOOGLE_PRIMARY_SUBJECT_PATTERN =
  /\b(google|firebase|gemini|gemma|angular|flutter|android|webmcp|genkit|vertex\s*ai|chrome\s+built-?in|google\s+cloud|cloud\s+run|ai\s+studio)\b/i;

function isCodingCatUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) {
    return false;
  }
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === "codingcat.dev" || host === "www.codingcat.dev";
  } catch {
    return false;
  }
}

export function resolveDiscoveredPrograms(
  title: string,
  haystack: string,
  rawTags: string[] = []
): string[] {
  const inferred = inferPrograms(haystack, rawTags);
  const mentionsCompetitor = NON_GOOGLE_COMPETITOR_PATTERN.test(haystack);
  const googleIsPrimary = GOOGLE_PRIMARY_SUBJECT_PATTERN.test(title);

  if (mentionsCompetitor && !googleIsPrimary) {
    const filtered = inferred.filter((program) => program !== "gde");
    return filtered.length > 0 ? filtered : ["generic"];
  }

  return inferred;
}

function mergeTags(haystack: string, rawTags: string[] = []): string[] {
  const advocuTags = mapToAdvocuTags(haystack);
  const combined: string[] = [];
  for (const tag of [...advocuTags, ...rawTags]) {
    const clean = tag.trim();
    if (clean && !combined.includes(clean)) {
      combined.push(clean);
    }
  }
  return combined.slice(0, 10);
}

function mapSanityDocType(docType: string): { pathPrefix: string; contentType: ContentType } {
  if (docType === "podcast") {
    return { pathPrefix: "podcast", contentType: "Podcasts" };
  }
  if (docType === "course") {
    return { pathPrefix: "course", contentType: "Courses" };
  }
  return { pathPrefix: "post", contentType: "Articles" };
}

interface SanityDoc {
  _id?: string;
  _type?: string;
  title?: string;
  slug?: string;
  date?: string;
  _createdAt?: string;
  excerpt?: string;
  tags?: Array<string | null>;
}

async function discoverSanity(
  options: DiscoverOptions,
  fetchFn: typeof fetch
): Promise<ActivityInput[]> {
  const projectId =
    options.sanityProjectId || process.env.SANITY_STUDIO_PROJECT_ID || DEFAULT_SANITY_PROJECT_ID;
  const dataset = options.sanityDataset || process.env.SANITY_DATASET || DEFAULT_SANITY_DATASET;
  const maxResults = options.maxResults ?? 25;
  const sinceFilter = options.since
    ? ` && coalesce(date, _createdAt) >= "${options.since.replace(/"/g, "")}"`
    : "";

  const groq = `*[_type in ["post", "podcast", "course"] && !(_id in path("drafts.**"))${sinceFilter}] | order(coalesce(date, _createdAt) desc)[0...${maxResults}] {
    _id,
    _type,
    title,
    "slug": slug.current,
    date,
    _createdAt,
    excerpt,
    "tags": tags[].label
  }`;

  const url = `https://${projectId}.api.sanity.io/v2025-02-19/data/query/${dataset}?query=${encodeURIComponent(groq)}`;
  const res = await fetchFn(url, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Sanity query returned HTTP ${res.status}`);
  }

  const data = (await res.json()) as { result?: SanityDoc[] };
  const items: ActivityInput[] = [];

  for (const doc of data.result ?? []) {
    if (!doc.slug || !doc.title) {
      continue;
    }
    const docType = doc._type ?? "post";
    const { pathPrefix, contentType } = mapSanityDocType(docType);
    const docTags = (doc.tags ?? []).filter((t): t is string => typeof t === "string" && t.length > 0);
    const haystack = `${doc.title} ${doc.excerpt ?? ""} ${docTags.join(" ")}`;
    const activityDate = normalizeDatePrefix(doc.date || doc._createdAt);
    if (options.since && activityDate < options.since) {
      continue;
    }

    const programs = resolveDiscoveredPrograms(doc.title, haystack, docTags);
    const tags = mergeTags(haystack, docTags);
    const externalIds: Record<string, string> = {};
    if (doc._id) {
      externalIds.sanity = doc._id;
    }

    items.push({
      programs,
      activityType: "content-creation",
      contentType,
      title: doc.title.slice(0, 200),
      description: (doc.excerpt || doc.title).slice(0, 2000),
      url: `https://codingcat.dev/${pathPrefix}/${doc.slug}`,
      activityDate,
      tags,
      metrics: {},
      source: "sanity",
      status: "logged",
      externalIds,
    });
  }

  return items;
}

interface YouTubeSearchItem {
  id?: { videoId?: string };
  snippet?: {
    title?: string;
    description?: string;
    publishedAt?: string;
  };
}

async function discoverYouTube(
  options: DiscoverOptions,
  fetchFn: typeof fetch
): Promise<{ items: ActivityInput[]; skippedReason?: string }> {
  const apiKey = options.youtubeApiKey ?? process.env.YOUTUBE_API_KEY;
  if (!isConfiguredSecret(apiKey)) {
    return { items: [], skippedReason: "YOUTUBE_API_KEY not configured" };
  }

  const channelId =
    options.youtubeChannelId || process.env.CODINGCAT_CHANNEL_ID || DEFAULT_YOUTUBE_CHANNEL_ID;
  const maxResults = Math.min(options.maxResults ?? 25, 50);

  const url = new URL("https://www.googleapis.com/youtube/v3/search");
  url.searchParams.set("part", "snippet");
  url.searchParams.set("channelId", channelId);
  url.searchParams.set("order", "date");
  url.searchParams.set("type", "video");
  url.searchParams.set("maxResults", String(maxResults));
  if (options.since) {
    url.searchParams.set("publishedAfter", `${options.since}T00:00:00Z`);
  }
  url.searchParams.set("key", apiKey!);

  const res = await fetchFn(url.toString(), {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`YouTube Data API returned HTTP ${res.status}`);
  }

  const data = (await res.json()) as { items?: YouTubeSearchItem[] };
  const items: ActivityInput[] = [];

  for (const item of data.items ?? []) {
    const videoId = item.id?.videoId;
    const snippet = item.snippet;
    if (!videoId || !snippet?.title) {
      continue;
    }

    const activityDate = normalizeDatePrefix(snippet.publishedAt);
    if (options.since && activityDate < options.since) {
      continue;
    }

    const haystack = `${snippet.title} ${snippet.description ?? ""}`;
    items.push({
      programs: resolveDiscoveredPrograms(snippet.title, haystack),
      activityType: "content-creation",
      contentType: "Videos",
      title: snippet.title.slice(0, 200),
      description: (snippet.description || snippet.title).slice(0, 2000),
      url: `https://www.youtube.com/watch?v=${videoId}`,
      activityDate,
      tags: mergeTags(haystack),
      metrics: {},
      source: "youtube",
      status: "logged",
      externalIds: { youtube: videoId },
    });
  }

  return { items };
}

interface DevToArticle {
  id?: number;
  title?: string;
  description?: string;
  url?: string;
  canonical_url?: string;
  published_at?: string;
  tag_list?: string[] | string;
  page_views_count?: number;
  public_reactions_count?: number;
}

async function discoverDevTo(
  options: DiscoverOptions,
  fetchFn: typeof fetch
): Promise<{ items: ActivityInput[]; skippedReason?: string }> {
  const username = (options.devtoUsername ?? process.env.DEVTO_USERNAME ?? "").trim();
  if (!username) {
    return { items: [], skippedReason: "DEVTO_USERNAME not configured" };
  }

  const perPage = Math.min(options.maxResults ?? 25, 100);
  const url = `https://dev.to/api/articles?username=${encodeURIComponent(username)}&per_page=${perPage}`;
  const res = await fetchFn(url, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`DEV.to API returned HTTP ${res.status}`);
  }

  const articles = (await res.json()) as DevToArticle[];
  const items: ActivityInput[] = [];

  for (const article of articles) {
    const rawMirrorUrl = article.url?.trim();
    const rawCanonicalUrl = article.canonical_url?.trim();
    const articleUrl = rawMirrorUrl || rawCanonicalUrl;
    if (!article.title || !articleUrl) {
      continue;
    }
    const activityDate = normalizeDatePrefix(article.published_at);
    if (options.since && activityDate < options.since) {
      continue;
    }

    const rawTags = Array.isArray(article.tag_list)
      ? article.tag_list
      : typeof article.tag_list === "string"
        ? article.tag_list.split(",").map((t) => t.trim())
        : [];
    const haystack = `${article.title} ${article.description ?? ""} ${rawTags.join(" ")}`;

    const metrics: { views?: number; readers?: number } = {};
    if (typeof article.page_views_count === "number" && article.page_views_count >= 0) {
      metrics.views = Math.trunc(article.page_views_count);
    } else if (
      typeof article.public_reactions_count === "number" &&
      article.public_reactions_count >= 0
    ) {
      metrics.readers = Math.trunc(article.public_reactions_count);
    }

    const externalIds: Record<string, string> = {};
    if (article.id !== undefined) {
      externalIds.devto = String(article.id);
    }

    const originalFromDesc = extractOriginalCanonicalUrl(article.description);
    const canonicalHint =
      (rawCanonicalUrl && isCodingCatUrl(rawCanonicalUrl) ? rawCanonicalUrl : undefined) ??
      originalFromDesc;
    const isCrossPost = Boolean(canonicalHint && !isCodingCatUrl(articleUrl));

    items.push({
      programs: resolveDiscoveredPrograms(article.title, haystack, rawTags),
      activityType: "content-creation",
      contentType: "Articles",
      title: article.title.slice(0, 200),
      description: (article.description || article.title).slice(0, 2000),
      url: articleUrl,
      activityDate,
      tags: mergeTags(haystack, rawTags),
      metrics,
      isCrossPost,
      additionalLinks: canonicalHint && isCrossPost ? `Original: ${canonicalHint}` : undefined,
      source: "devto",
      status: "logged",
      externalIds,
    });
  }

  return { items };
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

function extractXmlTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const match = block.match(re);
  return match?.[1] ? decodeXmlEntities(match[1]) : "";
}

function extractXmlTags(block: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "gi");
  const results: string[] = [];
  for (const match of block.matchAll(re)) {
    const val = match[1] ? decodeXmlEntities(match[1]) : "";
    if (val) results.push(val);
  }
  return results;
}

function normalizeHashnodeHost(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withScheme);
    return parsed.host.toLowerCase();
  } catch {
    return trimmed.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
  }
}

interface HashnodePostNode {
  id?: string;
  title?: string;
  brief?: string;
  url?: string;
  canonicalUrl?: string;
  publishedAt?: string;
  views?: number;
  tags?: Array<{ name?: string }>;
}

interface HashnodeResponse {
  data?: {
    publication?: {
      posts?: {
        edges?: Array<{ node?: HashnodePostNode }>;
      };
    };
  };
  errors?: Array<{ message?: string }>;
}

async function discoverHashnodeViaGraphql(
  host: string,
  maxItems: number,
  since: string | undefined,
  fetchFn: typeof fetch
): Promise<ActivityInput[] | null> {
  const token = process.env.HASHNODE_PAT || process.env.HASHNODE_ACCESS_TOKEN || "";
  const query = `
    query PublicationPosts($host: String!, $first: Int!) {
      publication(host: $host) {
        posts(first: $first) {
          edges {
            node {
              id
              title
              brief
              url
              canonicalUrl
              publishedAt
              views
              tags {
                name
              }
            }
          }
        }
      }
    }
  `;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "User-Agent": "codingcat-devrel/0.1.1",
  };
  if (isConfiguredSecret(token)) {
    headers.Authorization = token.trim();
  }

  const res = await fetchFn("https://gql-beta.hashnode.com", {
    method: "POST",
    headers,
    body: JSON.stringify({ query, variables: { host, first: maxItems } }),
  });

  if (!res.ok) {
    return null;
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("json")) {
    return null;
  }

  const payload = (await res.json()) as HashnodeResponse;
  if (payload.errors && payload.errors.length > 0 && !payload.data?.publication) {
    return null;
  }

  const edges = payload.data?.publication?.posts?.edges;
  if (!edges) {
    return null;
  }

  const items: ActivityInput[] = [];
  for (const edge of edges) {
    const node = edge.node;
    if (!node?.title || !node.url) {
      continue;
    }

    const activityDate = normalizeDatePrefix(node.publishedAt);
    if (since && activityDate < since) {
      continue;
    }

    const rawTags = (node.tags ?? [])
      .map((t) => t.name ?? "")
      .filter((name) => name.length > 0);
    const haystack = `${node.title} ${node.brief ?? ""} ${rawTags.join(" ")}`;

    const metrics: { views?: number } = {};
    if (typeof node.views === "number" && node.views >= 0) {
      metrics.views = Math.trunc(node.views);
    }

    const externalIds: Record<string, string> = {};
    if (node.id) {
      externalIds.hashnode = node.id;
    }

    const originalFromBrief = extractOriginalCanonicalUrl(node.brief);
    const canonicalHint =
      (node.canonicalUrl && isCodingCatUrl(node.canonicalUrl) ? node.canonicalUrl : undefined) ??
      originalFromBrief;
    const isCrossPost = Boolean(canonicalHint && !isCodingCatUrl(node.url));

    items.push({
      programs: resolveDiscoveredPrograms(node.title, haystack, rawTags),
      activityType: "content-creation",
      contentType: "Articles",
      title: node.title.slice(0, 200),
      description: (node.brief || node.title).slice(0, 2000),
      url: node.url,
      activityDate,
      tags: mergeTags(haystack, rawTags),
      metrics,
      isCrossPost,
      additionalLinks: canonicalHint && isCrossPost ? `Original: ${canonicalHint}` : undefined,
      source: "hashnode",
      status: "logged",
      externalIds,
    });
  }

  return items;
}

async function discoverHashnode(
  options: DiscoverOptions,
  fetchFn: typeof fetch
): Promise<{ items: ActivityInput[]; skippedReason?: string }> {
  const rawHost = (options.hashnodeHost ?? process.env.HASHNODE_HOST ?? "").trim();
  const host = normalizeHashnodeHost(rawHost);
  if (!host) {
    return { items: [], skippedReason: "HASHNODE_HOST not configured" };
  }

  const maxItems = Math.min(options.maxResults ?? 20, 50);

  // Prefer Hashnode Pro GraphQL endpoint (includes view counts and tags),
  // falling back to public RSS for non-Pro publications.
  try {
    const graphqlItems = await discoverHashnodeViaGraphql(host, maxItems, options.since, fetchFn);
    if (graphqlItems !== null) {
      return { items: graphqlItems };
    }
  } catch {
    // Fall through to RSS fallback
  }

  const rssUrl = `https://${host}/rss.xml`;

  const res = await fetchFn(rssUrl, {
    headers: {
      Accept: "application/rss+xml, application/xml, text/xml",
      "User-Agent": "codingcat-devrel/0.1.1",
    },
  });
  if (!res.ok) {
    throw new Error(`Hashnode RSS feed (${rssUrl}) returned HTTP ${res.status}`);
  }

  const xml = await res.text();
  const itemMatches = xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi);
  const items: ActivityInput[] = [];

  for (const match of itemMatches) {
    if (items.length >= maxItems) break;
    const block = match[1] ?? "";
    const title = extractXmlTag(block, "title");
    const link = extractXmlTag(block, "link");
    if (!title || !link) {
      continue;
    }

    const pubDateRaw = extractXmlTag(block, "pubDate");
    const parsedDate = pubDateRaw ? new Date(pubDateRaw) : undefined;
    const isoDate =
      parsedDate && !Number.isNaN(parsedDate.getTime())
        ? parsedDate.toISOString().slice(0, 10)
        : normalizeDatePrefix(pubDateRaw);

    if (options.since && isoDate < options.since) {
      continue;
    }

    const description = extractXmlTag(block, "description") || title;
    const guid = extractXmlTag(block, "guid");
    const rawTags = extractXmlTags(block, "category");
    const haystack = `${title} ${description} ${rawTags.join(" ")}`;

    const externalIds: Record<string, string> = {};
    if (guid) {
      externalIds.hashnode = guid;
    }

    const canonicalHint = extractOriginalCanonicalUrl(description);
    const isCrossPost = Boolean(canonicalHint && !isCodingCatUrl(link));

    items.push({
      programs: resolveDiscoveredPrograms(title, haystack, rawTags),
      activityType: "content-creation",
      contentType: "Articles",
      title: title.slice(0, 200),
      description: description.slice(0, 2000),
      url: link,
      activityDate: isoDate,
      tags: mergeTags(haystack, rawTags),
      metrics: {},
      isCrossPost,
      additionalLinks: canonicalHint && isCrossPost ? `Original: ${canonicalHint}` : undefined,
      source: "hashnode",
      status: "logged",
      externalIds,
    });
  }

  return { items };
}

interface GitHubRepo {
  id?: number;
  name?: string;
  full_name?: string;
  description?: string | null;
  html_url?: string;
  pushed_at?: string;
  updated_at?: string;
  stargazers_count?: number;
  topics?: string[];
  language?: string | null;
  fork?: boolean;
}

async function discoverGitHub(
  options: DiscoverOptions,
  fetchFn: typeof fetch
): Promise<{ items: ActivityInput[]; skippedReason?: string }> {
  const username = (options.githubUsername ?? process.env.GITHUB_USERNAME ?? "").trim();
  if (!username) {
    return { items: [], skippedReason: "GITHUB_USERNAME not configured" };
  }

  const perPage = Math.min(options.maxResults ?? 25, 100);
  const url = `https://api.github.com/users/${encodeURIComponent(username)}/repos?sort=updated&per_page=${perPage}`;
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "codingcat-devrel",
  };
  const token = options.githubToken ?? process.env.GITHUB_TOKEN;
  if (isConfiguredSecret(token)) {
    headers.Authorization = `Bearer ${token!.trim()}`;
  }

  const res = await fetchFn(url, { headers });
  if (!res.ok) {
    throw new Error(`GitHub API returned HTTP ${res.status}`);
  }

  const repos = (await res.json()) as GitHubRepo[];
  const items: ActivityInput[] = [];

  for (const repo of repos) {
    if (repo.fork || !repo.html_url || !repo.name) {
      continue;
    }

    const activityDate = normalizeDatePrefix(repo.pushed_at || repo.updated_at);
    if (options.since && activityDate < options.since) {
      continue;
    }

    const rawTags = [
      ...(repo.topics ?? []),
      ...(repo.language ? [repo.language] : []),
    ];
    const title = (repo.full_name || repo.name).slice(0, 200);
    const description = (repo.description || `Open-source repository ${title}`).slice(0, 2000);
    const haystack = `${title} ${description} ${rawTags.join(" ")} github open-source`;

    const inferred = inferPrograms(haystack, rawTags);
    const programs = inferred.includes("github-stars")
      ? inferred
      : ["github-stars", ...inferred.filter((p) => p !== "generic")];

    const metrics: { stars?: number } = {};
    if (typeof repo.stargazers_count === "number" && repo.stargazers_count >= 0) {
      metrics.stars = Math.trunc(repo.stargazers_count);
    }

    const externalIds: Record<string, string> = {};
    if (repo.id !== undefined) {
      externalIds.github = String(repo.id);
    }

    items.push({
      programs,
      activityType: "open-source",
      contentType: "Code contribution",
      title,
      description,
      url: repo.html_url,
      activityDate,
      tags: mergeTags(haystack, rawTags),
      metrics,
      source: "github",
      status: "logged",
      externalIds,
    });
  }

  return { items };
}

export async function discoverActivities(
  options: DiscoverOptions = {}
): Promise<DiscoverResult> {
  const requestedSources =
    options.sources && options.sources.length > 0
      ? options.sources
      : [...ALL_DISCOVERY_SOURCES];
  const fetchFn = options.fetchImpl ?? globalThis.fetch;

  const sourcesChecked: DiscoverySource[] = [];
  const sourcesSkipped: Array<{ source: DiscoverySource; reason: string }> = [];
  const errors: Array<{ source: DiscoverySource; message: string }> = [];
  let items: ActivityInput[] = [];

  for (const source of requestedSources) {
    try {
      if (source === "sanity") {
        sourcesChecked.push(source);
        const found = await discoverSanity(options, fetchFn);
        items.push(...found);
      } else if (source === "youtube") {
        const res = await discoverYouTube(options, fetchFn);
        if (res.skippedReason) {
          sourcesSkipped.push({ source, reason: res.skippedReason });
        } else {
          sourcesChecked.push(source);
          items.push(...res.items);
        }
      } else if (source === "devto") {
        const res = await discoverDevTo(options, fetchFn);
        if (res.skippedReason) {
          sourcesSkipped.push({ source, reason: res.skippedReason });
        } else {
          sourcesChecked.push(source);
          items.push(...res.items);
        }
      } else if (source === "hashnode") {
        const res = await discoverHashnode(options, fetchFn);
        if (res.skippedReason) {
          sourcesSkipped.push({ source, reason: res.skippedReason });
        } else {
          sourcesChecked.push(source);
          items.push(...res.items);
        }
      } else if (source === "github") {
        const res = await discoverGitHub(options, fetchFn);
        if (res.skippedReason) {
          sourcesSkipped.push({ source, reason: res.skippedReason });
        } else {
          sourcesChecked.push(source);
          items.push(...res.items);
        }
      }
    } catch (error) {
      sourcesChecked.push(source);
      errors.push({
        source,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (options.program) {
    const targetProgram = options.program.trim().toLowerCase();
    items = items.filter((item) =>
      (item.programs ?? []).some((program) => program.toLowerCase() === targetProgram)
    );
  }

  return {
    sourcesChecked,
    sourcesSkipped,
    errors,
    items,
  };
}

export async function syncSourcesToLedger(
  ledger: ActivityLedger,
  options: SyncSourcesOptions = {}
): Promise<SyncSourcesResult> {
  const dryRun = options.dryRun === true;
  const discovery = await discoverActivities(options);

  const added: ActivityRecord[] = [];
  const duplicates: ActivityRecord[] = [];
  const wouldAdd: ActivityInput[] = [];
  const wouldDuplicate: ActivityInput[] = [];

  for (const rawItem of discovery.items) {
    let item = rawItem;
    if (item.isCrossPost && !item.canonicalParentId) {
      const canonicalHint =
        extractOriginalCanonicalUrl(item.additionalLinks) ??
        extractOriginalCanonicalUrl(item.description);
      if (canonicalHint) {
        const parent = ledger.findByUrl(canonicalHint);
        if (parent) {
          item = { ...item, canonicalParentId: parent.id };
        }
      }
    }

    if (dryRun) {
      const existing = item.url ? ledger.findByUrl(item.url) : undefined;
      if (existing) {
        wouldDuplicate.push(item);
      } else {
        wouldAdd.push(item);
      }
      continue;
    }

    const result = ledger.add(item);
    if (result.duplicate) {
      duplicates.push(result.record);
    } else {
      added.push(result.record);
    }
  }

  return {
    discovery,
    dryRun,
    added,
    duplicates,
    wouldAdd,
    wouldDuplicate,
  };
}
