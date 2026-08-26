import type { SerpProvider } from "../serp";
import type { AiAnswer, AiSurface, AskOptions } from "./surface";

/**
 * Google's AI Overview, read through whichever SERP provider is configured.
 *
 * Sampled once by default, unlike the LLM surfaces. An AI Overview is a
 * server-side artifact rather than a fresh generation per request, so a second
 * fetch mostly buys another paid SERP credit — and on SerpApi it can mean two
 * credits, because a lazy-loaded overview needs a follow-up call with a
 * short-lived page token.
 *
 * Of all four surfaces this is the one with actual local search volume behind
 * it, so a low mention rate here matters more than a low one elsewhere.
 */
export function createAiOverviewSurface(provider: SerpProvider): AiSurface {
  return {
    name: "ai-overview",
    label: "Google AI Overview",
    maxUsefulSamples: 1,
    // A rough per-search blend of SerpApi and DataForSEO list pricing.
    costPerCallUsd: 0.005,

    availability() {
      if (provider.name === "mock") {
        return { ok: true, note: "Offline fixtures — not real AI Overview data." };
      }
      return {
        ok: true,
        note: "Read through your SERP provider. Google only returns AI Overviews for English queries in a limited set of countries.",
      };
    },

    async ask({ query, location }: AskOptions): Promise<AiAnswer> {
      const result = await provider.aiOverview({ query, location });

      if (result.error && !result.present) {
        // Google declining to generate an overview is normal and expected —
        // especially for pure local-intent queries, which return one only
        // about 15% of the time. That is a finding, not a failure.
        return { text: "", citations: [], empty: true };
      }

      if (result.error) throw new Error(result.error);

      return {
        text: result.text,
        citations: result.citations,
        empty: !result.present,
      };
    },
  };
}
