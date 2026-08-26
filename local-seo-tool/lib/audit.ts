import "server-only";

import { randomUUID } from "node:crypto";
import { buildAeoIssues, buildIntentQueries, runAeoAudit } from "./aeo";
import { buildAiVisibilityIssues, runAiVisibility } from "./aiVisibility";
import { generateAnalysis } from "./anthropic";
import { buildBacklinkIssues, runBacklinkGap } from "./backlinks";
import { buildCitationIssues, runCitationSweep } from "./citations";
import { crawlPage } from "./crawler";
import { getPreviousSnapshot, saveAudit } from "./db";
import { buildEntityIssues, buildEntityReport } from "./entity";
import { analyseReviews, buildReviewIssues, findYourListing } from "./reviews";
import { buildLocalBusinessSchema } from "./schema";
import { computeScores } from "./scoring";
import { getSerpProvider } from "./serp";
import type {
  AeoReport,
  AiVisibilityReport,
  AuditResult,
  BacklinkGapReport,
  BusinessInput,
  CitationReport,
  EntityReport,
  Issue,
  LocalPackResult,
  OnPageReport,
  ReviewSignals,
} from "./types";
import { domainOf, isoNow } from "./utils";

export type ProgressFn = (step: string, message: string) => void;
export type WarnFn = (message: string) => void;

/** Severity order used to sort the combined findings list. */
const SEVERITY_RANK = { critical: 0, warning: 1, info: 2, pass: 3 } as const;

export function validateInput(raw: unknown): { input: BusinessInput } | { error: string } {
  if (typeof raw !== "object" || raw === null) return { error: "Request body must be an object." };
  const body = raw as Record<string, unknown>;

  const str = (key: string): string | undefined => {
    const value = body[key];
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  };

  const name = str("name");
  const city = str("city");
  const keyword = str("keyword");

  if (!name) return { error: "Business name is required." };
  if (!city) return { error: "Target location is required." };
  if (!keyword) return { error: "Target keyword is required." };

  const website = str("website");
  if (website) {
    try {
      new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`);
    } catch {
      return { error: `"${website}" is not a valid website URL.` };
    }
  }

  const services = Array.isArray(body.services)
    ? body.services.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
    : undefined;

  return {
    input: {
      name,
      street: str("street"),
      city,
      state: str("state"),
      postalCode: str("postalCode"),
      country: str("country") ?? "US",
      phone: str("phone"),
      website,
      category: str("category"),
      services,
      hours: str("hours"),
      keyword,
    },
  };
}

export interface RunAuditOptions {
  input: BusinessInput;
  onProgress?: ProgressFn;
  onWarning?: WarnFn;
  /** Skip the database write — used by the offline smoke test. */
  persist?: boolean;
}

/**
 * The whole pipeline.
 *
 * Every external call is wrapped so that one failure degrades that section
 * rather than losing the run: a SERP outage should still give you the on-page
 * audit you paid nothing for.
 */
export async function runAudit({
  input,
  onProgress = () => {},
  onWarning = () => {},
  persist = true,
}: RunAuditOptions): Promise<AuditResult> {
  const id = randomUUID();
  const createdAt = isoNow();
  const warnings: string[] = [];
  const timings: Record<string, number> = {};

  const warn = (message: string) => {
    warnings.push(message);
    onWarning(message);
  };

  const time = async <T>(label: string, work: () => Promise<T>): Promise<T> => {
    const started = Date.now();
    try {
      return await work();
    } finally {
      timings[label] = Date.now() - started;
    }
  };

  const provider = getSerpProvider();
  const location = [input.city, input.state].filter(Boolean).join(", ");

  if (provider.name === "mock") {
    warn(
      "SERP_PROVIDER is set to mock — competitor and citation data on this run are fabricated fixtures, not live search results.",
    );
  }

  // --- stage 1: everything that can run concurrently ----------------------
  onProgress("serp", `Fetching the Google local pack for "${input.keyword}" in ${location}…`);
  onProgress("crawl", input.website ? `Crawling ${input.website}…` : "No website supplied — skipping the crawl.");
  onProgress("citations", "Sweeping directories for citation consistency…");

  const [packSettled, crawlSettled, citationSettled] = await Promise.allSettled([
    time("serp", () => provider.localPack({ keyword: input.keyword, location, limit: 3 })),
    input.website
      ? time("crawl", () => crawlPage({ url: input.website as string, business: input }))
      : Promise.resolve(null),
    time("citations", () => runCitationSweep({ business: input, provider, location })),
  ]);

  let localPack: LocalPackResult | null = null;
  if (packSettled.status === "fulfilled") {
    localPack = packSettled.value;
    onProgress("serp", `Map pack returned ${localPack.competitors.length} competitors.`);
  } else {
    warn(`Map pack lookup failed: ${errorMessage(packSettled.reason)}`);
  }

  let onPage: OnPageReport | null = null;
  if (crawlSettled.status === "fulfilled") {
    onPage = crawlSettled.value;
    if (onPage) onProgress("crawl", `Crawled ${onPage.finalUrl} — ${onPage.wordCount} words, ${onPage.issues.length} findings.`);
  } else {
    warn(`Could not crawl ${input.website}: ${errorMessage(crawlSettled.reason)}`);
  }

  let citations: CitationReport | null = null;
  if (citationSettled.status === "fulfilled") {
    citations = citationSettled.value;
    onProgress(
      "citations",
      `Found listings on ${citations.listedCount} of ${citations.totalChecked} directories.`,
    );
  } else {
    warn(`Citation sweep failed: ${errorMessage(citationSettled.reason)}`);
  }

  // --- stage 2: things that depend on the map pack ------------------------
  let reviews: ReviewSignals | null = null;
  if (localPack) {
    const previous = persist ? safely(() => getPreviousSnapshot(input.keyword, input.city, id), warn) : null;
    reviews = analyseReviews({ business: input, localPack, previous });
    if (reviews.velocity) {
      onProgress(
        "reviews",
        `Comparing against your audit from ${reviews.velocity.daysElapsed} days ago for review velocity.`,
      );
    }
  }

  let backlinks: BacklinkGapReport | null = null;
  if (localPack) {
    onProgress("backlinks", "Checking the competitor backlink gap…");
    const competitorDomains = localPack.competitors
      .map((competitor) => competitor.domain)
      .filter((domain): domain is string => Boolean(domain));

    try {
      backlinks = await time("backlinks", () =>
        runBacklinkGap({ yourDomain: domainOf(input.website), competitorDomains }),
      );
      if (!backlinks.enabled) onProgress("backlinks", backlinks.note);
    } catch (error) {
      warn(`Backlink analysis failed: ${errorMessage(error)}`);
    }
  }

  // --- stage 3: entity, answer engines and AI visibility -------------------
  const entity: EntityReport = buildEntityReport({ business: input, onPage, citations, localPack });

  onProgress("aeo", "Mining People Also Ask and checking answer readiness…");
  let aeo: AeoReport | null = null;
  try {
    aeo = await time("aeo", () => runAeoAudit({ business: input, provider, location, onPage }));
    onProgress("aeo", `${aeo.coveredCount} of ${aeo.questions.length} questions covered on the page.`);
  } catch (error) {
    warn(`Answer-engine audit failed: ${errorMessage(error)}`);
  }

  let aiVisibility: AiVisibilityReport | null = null;
  try {
    aiVisibility = await time("aiVisibility", () =>
      runAiVisibility({
        business: input,
        provider,
        location,
        queries: aeo?.queries ?? buildIntentQueries(input),
        competitors: localPack?.competitors ?? [],
        onProgress: (message) => onProgress("ai-visibility", message),
      }),
    );

    if (!aiVisibility.enabled) {
      onProgress("ai-visibility", aiVisibility.note);
    } else {
      onProgress(
        "ai-visibility",
        `${aiVisibility.totalSamples} samples across ${aiVisibility.surfaces.filter((s) => s.available).length} surfaces (~$${aiVisibility.estimatedCostUsd}).`,
      );
    }
  } catch (error) {
    warn(`AI visibility check failed: ${errorMessage(error)}`);
  }

  // --- stage 4: deterministic findings and scores -------------------------
  const issues: Issue[] = [
    ...(onPage?.issues ?? []),
    ...(citations ? buildCitationIssues(citations, input) : []),
    ...(backlinks ? buildBacklinkIssues(backlinks) : []),
    ...(reviews ? buildReviewIssues(reviews, input) : []),
    ...buildEntityIssues(entity, input),
    ...(aeo ? buildAeoIssues(aeo, input) : []),
    ...(aiVisibility ? buildAiVisibilityIssues(aiVisibility, input) : []),
  ].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);

  const scores = computeScores({ onPage, citations, backlinks, reviews, aeo, aiVisibility, entity });
  onProgress("score", `Scored ${scores.overall}/100 across ${scores.components.length} checks.`);

  // --- stage 5: the model -------------------------------------------------
  onProgress("ai", "Generating the action plan, GMB copy and on-page rewrites…");
  let ai = null;
  try {
    ai = await time("ai", () =>
      generateAnalysis({
        business: input,
        scores,
        localPack,
        onPage,
        citations,
        backlinks,
        reviews,
        entity,
        aeo,
        aiVisibility,
        issues,
      }),
    );
  } catch (error) {
    warn(`The analysis step failed: ${errorMessage(error)}. All measured data below is still valid.`);
  }

  // --- stage 6: schema ----------------------------------------------------
  // Built from the form input every time; the model only contributes prose and
  // lists, so a model failure still leaves you with valid JSON-LD.
  const schema = buildLocalBusinessSchema({
    business: input,
    serviceTypes: ai?.schemaSuggestions?.serviceTypes,
    description: ai?.schemaSuggestions?.description,
    areaServed: ai?.schemaSuggestions?.areaServed,
  });

  const result: AuditResult = {
    id,
    createdAt,
    input,
    scores,
    localPack,
    onPage,
    citations,
    backlinks,
    reviews,
    entity,
    aeo,
    aiVisibility,
    schema,
    ai,
    issues,
    warnings,
    timings,
  };

  if (persist) {
    const youName = localPack ? (findYourListing(localPack.competitors, input)?.name ?? "") : "";
    try {
      saveAudit(result, youName);
      onProgress("save", "Saved to local history.");
    } catch (error) {
      warn(`Could not save this audit to history: ${errorMessage(error)}`);
    }
  }

  return result;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function safely<T>(work: () => T, warn: WarnFn): T | null {
  try {
    return work();
  } catch (error) {
    warn(`History lookup failed: ${errorMessage(error)}`);
    return null;
  }
}
