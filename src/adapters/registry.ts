import type { DevRelAdapter } from "../core/types.js";
import { advocuAdapter } from "./advocu.js";
import { awsCommunityBuildersAdapter, awsHeroesAdapter } from "./aws.js";
import { cloudflareChampionsAdapter } from "./cloudflare.js";
import {
  genericAdapter,
  microsoftMvpAdapter,
  sanityAmbassadorAdapter,
} from "./extensible.js";
import { githubStarsAdapter } from "./github-stars.js";

const adapterRegistry = new Map<string, DevRelAdapter>();

export function registerAdapter(adapter: DevRelAdapter): void {
  const key = adapter.id.trim().toLowerCase();
  if (!key) {
    throw new Error("Adapter id must be a non-empty string.");
  }
  adapterRegistry.set(key, adapter);
}

export function getAdapter(id: string): DevRelAdapter | undefined {
  return adapterRegistry.get(id.trim().toLowerCase());
}

export function listAdapters(): DevRelAdapter[] {
  return Array.from(adapterRegistry.values());
}

const BUILTIN_ADAPTERS: DevRelAdapter[] = [
  advocuAdapter,
  awsCommunityBuildersAdapter,
  awsHeroesAdapter,
  githubStarsAdapter,
  cloudflareChampionsAdapter,
  microsoftMvpAdapter,
  sanityAmbassadorAdapter,
  genericAdapter,
];

for (const adapter of BUILTIN_ADAPTERS) {
  registerAdapter(adapter);
}
