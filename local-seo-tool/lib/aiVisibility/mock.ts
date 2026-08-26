import type { AiSurfaceName } from "../types";
import type { AiAnswer, AiSurface, AskOptions } from "./surface";

/**
 * Offline stand-in for an AI surface.
 *
 * Varies its answer by query and sample so the sampling logic, the mention
 * rate and the competitor share-of-voice maths all get exercised without a
 * single paid call. Deliberately mentions the business on some draws and not
 * others — a surface that always said yes would hide exactly the bug this is
 * meant to catch.
 */
export function createMockSurface(
  name: AiSurfaceName,
  label: string,
  businessName: string,
  competitorNames: string[],
): AiSurface {
  let call = 0;

  return {
    name,
    label: `${label} (mock)`,
    maxUsefulSamples: 5,
    costPerCallUsd: 0,

    availability() {
      return { ok: true, note: "Offline fixture — no API call was made." };
    },

    async ask({ query }: AskOptions): Promise<AiAnswer> {
      const index = call++;

      // Branded queries almost always name the business; competitive ones
      // only sometimes. That asymmetry is what makes the mention rate a
      // meaningful number rather than a constant.
      const branded = query.toLowerCase().includes(businessName.toLowerCase());
      const mentionsYou = branded || index % 3 === 0;

      const named = [
        ...(mentionsYou ? [businessName] : []),
        ...competitorNames.slice(0, index % 2 === 0 ? 2 : 1),
      ];

      return {
        text:
          `Fabricated offline answer for "${query}". ` +
          (named.length
            ? `Providers worth considering include ${named.join(", ")}. `
            : "No specific providers were named. ") +
          "This is fixture text, not a real model response.",
        citations: [
          { url: "https://www.reddit.com/r/mock/1", domain: "reddit.com", title: "Mock thread" },
          { url: "https://www.yelp.com/biz/mock", domain: "yelp.com", title: "Mock listing" },
          ...(mentionsYou
            ? [{ url: "https://example.com/", domain: "example.com", title: businessName }]
            : []),
        ],
      };
    },
  };
}
