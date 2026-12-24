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
  ADVOCU_DRAFT_TYPES,
  DEFAULT_ADVOCU_API_URL,
  advocuAdapter,
  buildAdvocuPayload,
  fetchAdvocuActivities,
  mapToAdvocuTags,
  patchAdvocuActivity,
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
