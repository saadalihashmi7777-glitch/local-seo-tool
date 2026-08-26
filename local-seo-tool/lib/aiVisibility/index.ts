import type {
  AiPromptResult,
  AiSample,
  AiSurfaceResult,
  AiVisibilityReport,
  BusinessInput,
  IntentQuery,
  Issue,
  LocalCompetitor,
} from "../types";
import { nameSimilarity, normalizeBusinessName } from "../nap";
import type { SerpProvider } from "../serp";
import { clamp, domainOf, isoNow } from "../utils";
import { createAiOverviewSurface } from "./aiOverview";
import { createClaudeSurface } from "./claude";
import { createMockSurface } from "./mock";
import { createOpenAiSurface } from "./openai";
import { createPerplexitySurface } from "./perplexity";
import type { AiSurface } from "./surface";

export type { AiSurface } from "./surface";

/**
 * GEO — measuring whether AI answers mention this business.
 *
 * The central design decision is that nothing here reports a yes/no. These
 * systems are non-deterministic: ask the same question three times and you can
 * get three different lists of businesses. A single draw is a coin flip
 * dressed up as a measurement, so every prompt is sampled repeatedly and the
 * result is reported as a mention *rate* over successful samples.
 *
 * The second decision is that competitor share of voice is computed alongside
 * it. "You were mentioned 33% of the time" is close to meaningless on its own;
 * "you 33%, the business two doors down 100%" is a brief.
 */

const DEFAULT_SAMPLES = 3;

function truthy(value: string | undefined): boolean {
  return value === "true" || value === "1" || value === "yes";
}

export function buildSurfaces(
  provider: SerpProvider,
  business: BusinessInput,
  competitors: LocalCompetitor[],
): AiSurface[] {
  // With a mock SERP provider the whole run is offline, so the LLM surfaces
  // are swapped for fixtures too rather than half the report being real.
  if (provider.name === "mock") {
    const competitorNames = competitors.map((competitor) => competitor.name);
    return [
      createAiOverviewSurface(provider),
      createMockSurface("claude", "Claude", business.name, competitorNames),
      createMockSurface("perplexity", "Perplexity", business.name, competitorNames),
      createMockSurface("chatgpt", "ChatGPT", business.name, competitorNames),
    ];
  }

  const surfaces: AiSurface[] = [];
  if (!truthy(process.env.AI_VISIBILITY_SKIP_AI_OVERVIEW)) {
    surfaces.push(createAiOverviewSurface(provider));
  }
  surfaces.push(createClaudeSurface(), createPerplexitySurface(), createOpenAiSurface());
  return surfaces;
}

/** Does this answer name the business? Tolerates the usual name variations. */
export function mentionsBusiness(text: string, name: string): boolean {
  if (!text.trim()) return false;

  const haystack = text.toLowerCase();
  const canonical = normalizeBusinessName(name);
  if (!canonical) return false;

  // Exact-ish first: the normalised name as a contiguous run of words.
  const normalizedHaystack = haystack.replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ");
  if (normalizedHaystack.includes(canonical)) return true;

  // Then a windowed similarity pass, so "Ironclad Plumbing Co." still matches
  // "Ironclad Plumbing" and "Ironclad Plumbing & Drain".
  const words = normalizedHaystack.split(" ");
  const size = canonical.split(" ").length;
  if (size === 0) return false;

  for (let i = 0; i + size <= words.length; i++) {
    const window = words.slice(i, i + size + 1).join(" ");
    if (nameSimilarity(window, name) >= 0.85) return true;
  }

  return false;
}

export interface AiVisibilityOptions {
  business: BusinessInput;
  provider: SerpProvider;
  location: string;
  queries: IntentQuery[];
  competitors: LocalCompetitor[];
  onProgress?: (message: string) => void;
}

export async function runAiVisibility({
  business,
  provider,
  location,
  queries,
  competitors,
  onProgress = () => {},
}: AiVisibilityOptions): Promise<AiVisibilityReport> {
  const configured = Number(process.env.AI_VISIBILITY_SAMPLES ?? DEFAULT_SAMPLES);
  const samplesPerPrompt = clamp(Number.isFinite(configured) ? configured : DEFAULT_SAMPLES, 1, 10);

  if (!truthy(process.env.ENABLE_AI_VISIBILITY) && provider.name !== "mock") {
    return {
      enabled: false,
      samplesPerPrompt,
      surfaces: [],
      overallMentionRate: null,
      totalSamples: 0,
      estimatedCostUsd: 0,
      note: "AI visibility is off. Set ENABLE_AI_VISIBILITY=true to enable it — it is the most expensive module per run.",
    };
  }

  const yourDomain = domainOf(business.website);
  const competitorNames = competitors.map((competitor) => competitor.name);
  const surfaces = buildSurfaces(provider, business, competitors);

  // Branded queries are useful but not worth three samples each on every
  // surface; the competitive ones are where the real signal is.
  const promptSet = queries.filter((query) => query.intent !== "branded").slice(0, 4);
  const branded = queries.find((query) => query.intent === "branded");
  if (branded) promptSet.push(branded);

  let totalSamples = 0;
  let estimatedCostUsd = 0;

  const results: AiSurfaceResult[] = [];

  for (const surface of surfaces) {
    const availability = surface.availability();

    if (!availability.ok) {
      results.push({
        surface: surface.name,
        label: surface.label,
        available: false,
        note: availability.note,
        prompts: [],
        mentionRate: null,
        citationRate: null,
        samplesRun: 0,
        failedSamples: 0,
        topCitedDomains: [],
        competitorShareOfVoice: [],
      });
      continue;
    }

    const samples = Math.min(samplesPerPrompt, surface.maxUsefulSamples);
    onProgress(
      `${surface.label}: ${promptSet.length} prompts × ${samples} sample${samples === 1 ? "" : "s"}…`,
    );

    const prompts: AiPromptResult[] = [];
    let failedSamples = 0;

    for (const query of promptSet) {
      // Samples run in sequence rather than in parallel. Repeat identical
      // requests fired simultaneously are the fastest way to trip a rate
      // limit, and the whole point is to get independent draws.
      const drawn: AiSample[] = [];

      for (let index = 0; index < samples; index++) {
        const started = Date.now();
        totalSamples++;
        estimatedCostUsd += surface.costPerCallUsd;

        try {
          const answer = await surface.ask({ query: query.query, location });
          const mentioned = mentionsBusiness(answer.text, business.name);

          drawn.push({
            index,
            ok: true,
            answerExcerpt: answer.text.slice(0, 600),
            citations: answer.citations,
            mentionedYou: mentioned,
            citedYourDomain: yourDomain
              ? answer.citations.some((citation) => citation.domain === yourDomain)
              : false,
            competitorsMentioned: competitorNames.filter((competitor) =>
              mentionsBusiness(answer.text, competitor),
            ),
            latencyMs: Date.now() - started,
          });
        } catch (error) {
          failedSamples++;
          drawn.push({
            index,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
            answerExcerpt: "",
            citations: [],
            mentionedYou: false,
            citedYourDomain: false,
            competitorsMentioned: [],
            latencyMs: Date.now() - started,
          });
        }
      }

      const successful = drawn.filter((sample) => sample.ok);

      prompts.push({
        query: query.query,
        intent: query.intent,
        samples: drawn,
        successfulSamples: successful.length,
        mentionRate:
          successful.length === 0
            ? null
            : Number(
                (successful.filter((s) => s.mentionedYou).length / successful.length).toFixed(2),
              ),
        citationRate:
          successful.length === 0
            ? null
            : Number(
                (successful.filter((s) => s.citedYourDomain).length / successful.length).toFixed(2),
              ),
      });
    }

    results.push(summariseSurface(surface, availability.note, prompts, failedSamples, competitorNames));
  }

  const rated = results.filter((result) => result.mentionRate !== null);
  const overallMentionRate =
    rated.length === 0
      ? null
      : Number(
          (rated.reduce((sum, result) => sum + (result.mentionRate ?? 0), 0) / rated.length).toFixed(
            2,
          ),
        );

  return {
    enabled: true,
    checkedAt: isoNow(),
    samplesPerPrompt,
    surfaces: results,
    overallMentionRate,
    totalSamples,
    estimatedCostUsd: Number(estimatedCostUsd.toFixed(3)),
    note:
      `Each prompt was asked ${samplesPerPrompt} time${samplesPerPrompt === 1 ? "" : "s"} per surface because these systems are non-deterministic — ` +
      "the same question can return different businesses on consecutive runs. Rates are over successful samples only. " +
      "Google AI Overview is sampled once: it is a server-side artifact rather than a fresh generation, so repeat fetches mostly cost credits.",
  };
}

function summariseSurface(
  surface: AiSurface,
  note: string,
  prompts: AiPromptResult[],
  failedSamples: number,
  competitorNames: string[],
): AiSurfaceResult {
  const allSamples = prompts.flatMap((prompt) => prompt.samples).filter((sample) => sample.ok);

  const domainCounts = new Map<string, number>();
  for (const sample of allSamples) {
    for (const domain of new Set(sample.citations.map((citation) => citation.domain))) {
      if (!domain) continue;
      domainCounts.set(domain, (domainCounts.get(domain) ?? 0) + 1);
    }
  }

  const shareOfVoice = competitorNames
    .map((name) => {
      const mentions = allSamples.filter((sample) =>
        sample.competitorsMentioned.includes(name),
      ).length;
      return {
        name,
        mentions,
        rate: allSamples.length === 0 ? 0 : Number((mentions / allSamples.length).toFixed(2)),
      };
    })
    .sort((a, b) => b.mentions - a.mentions);

  const rated = prompts.filter((prompt) => prompt.mentionRate !== null);

  return {
    surface: surface.name,
    label: surface.label,
    available: true,
    note,
    prompts,
    mentionRate:
      rated.length === 0
        ? null
        : Number(
            (rated.reduce((sum, p) => sum + (p.mentionRate ?? 0), 0) / rated.length).toFixed(2),
          ),
    citationRate:
      rated.length === 0
        ? null
        : Number(
            (rated.reduce((sum, p) => sum + (p.citationRate ?? 0), 0) / rated.length).toFixed(2),
          ),
    samplesRun: prompts.reduce((sum, prompt) => sum + prompt.samples.length, 0),
    failedSamples,
    topCitedDomains: [...domainCounts.entries()]
      .map(([domain, count]) => ({ domain, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12),
    competitorShareOfVoice: shareOfVoice,
  };
}

export function buildAiVisibilityIssues(
  report: AiVisibilityReport,
  business: BusinessInput,
): Issue[] {
  if (!report.enabled) return [];
  const issues: Issue[] = [];

  const active = report.surfaces.filter((surface) => surface.available);

  for (const surface of active) {
    if (surface.mentionRate === null) continue;

    const leader = surface.competitorShareOfVoice[0];

    if (surface.mentionRate === 0) {
      issues.push({
        severity: leader && leader.rate > 0.3 ? "critical" : "warning",
        area: "ai-visibility",
        title: `Never mentioned on ${surface.label}`,
        detail: leader
          ? `Across every sample, ${business.name} was not named once, while a competitor was named in ${Math.round(leader.rate * 100)}% of them.`
          : `Across every sample, ${business.name} was not named once.`,
        observed: `${surface.samplesRun} samples · you 0% · ${
          leader ? `${leader.name} ${Math.round(leader.rate * 100)}%` : "no competitor named either"
        }`,
      });
    } else if (leader && leader.rate > surface.mentionRate + 0.3) {
      issues.push({
        severity: "warning",
        area: "ai-visibility",
        title: `Outweighed by a competitor on ${surface.label}`,
        detail:
          "Share of voice inside AI answers is where the gap shows up before it shows up in traffic.",
        observed: `You ${Math.round(surface.mentionRate * 100)}% · ${leader.name} ${Math.round(leader.rate * 100)}%`,
      });
    }

    if (surface.failedSamples > 0) {
      issues.push({
        severity: "info",
        area: "ai-visibility",
        title: `Some ${surface.label} samples failed`,
        detail: "Rates for this surface are computed over the successful samples only.",
        observed: `${surface.failedSamples} of ${surface.samplesRun} failed`,
      });
    }
  }

  // The single most actionable pattern in the research: for local queries,
  // AI answers lean on directories and forums far more than on the business's
  // own website. If that shows up here, the fix is off-page, not on-page.
  const thirdParty = new Set<string>();
  const yourDomain = domainOf(business.website);

  for (const surface of active) {
    for (const entry of surface.topCitedDomains.slice(0, 6)) {
      if (entry.domain && entry.domain !== yourDomain) thirdParty.add(entry.domain);
    }
  }

  if (thirdParty.size > 0) {
    issues.push({
      severity: "info",
      area: "ai-visibility",
      title: "The sources AI answers actually cite",
      detail:
        "These are the pages the answers leaned on. Getting listed and reviewed well on them moves your visibility more than anything you can change on your own site.",
      observed: [...thirdParty].slice(0, 12).join(", "),
    });
  }

  return issues;
}
