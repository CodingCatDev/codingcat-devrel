export {
  buildStandardExport,
  escapeCsvCell,
  formatCsv,
  formatMarkdownTable,
  inferPrograms,
  summarizeActivities,
  type StandardExportConfig,
} from "./utils.js";

export {
  ADVOCU_DRAFTS_URL,
  ADVOCU_DRAFT_TYPES,
  DEFAULT_ADVOCU_API_URL,
  DEFAULT_GDE_MIN_AGE_DAYS,
  DEFAULT_GDE_MIN_REACH,
  DEFAULT_PATCH_MIN_DELTA,
  DEFAULT_PATCH_MIN_MULTIPLIER,
  advocuAdapter,
  buildAdvocuPayload,
  computeActivityAgeDays,
  fetchAdvocuActivities,
  mapToAdvocuTags,
  patchAdvocuActivity,
  patchEligibleAdvocuMetrics,
  resolveAdvocuDraftType,
  type AdvocuApiRequestOptions,
  type AdvocuBuiltPayload,
  type AdvocuDraftType,
  type AdvocuSubmitOptions,
} from "./advocu.js";

export { awsCommunityBuildersAdapter, awsHeroesAdapter } from "./aws.js";
export { githubStarsAdapter } from "./github-stars.js";
export { cloudflareChampionsAdapter } from "./cloudflare.js";
export {
  createProgramAdapter,
  genericAdapter,
  microsoftMvpAdapter,
  sanityAmbassadorAdapter,
  type ProgramAdapterConfig,
} from "./extensible.js";
export { getAdapter, listAdapters, registerAdapter } from "./registry.js";
