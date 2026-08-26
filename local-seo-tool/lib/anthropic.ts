import Anthropic from "@anthropic-ai/sdk";
import type {
  AeoReport,
  AiAnalysis,
  AiVisibilityReport,
  BacklinkGapReport,
  BusinessInput,
  CitationReport,
  EntityReport,
  Issue,
  LocalPackResult,
  OnPageReport,
  ReviewSignals,
  ScoreBreakdown,
} from "./types";
import { formatPhone } from "./nap";

if (typeof window !== "undefined") {
  throw new Error("lib/anthropic.ts is server-only — never import it from a Client Component.");
}

let client: Anthropic | null = null;

export function getAnthropic(): Anthropic {
  if (!client) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new Error("ANTHROPIC_API_KEY is not set. Copy .env.local.example to .env.local.");
    }
    client = new Anthropic({ apiKey });
  }
  return client;
}

export const MODEL = process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-5";

const SYSTEM_PROMPT = `You are a senior local SEO consultant writing an action plan for one business.

Everything you receive has already been measured: the map pack came from a live
SERP API, the on-page findings came from an actual crawl of the page, the
citation findings came from a search sweep, and the scores were computed by
deterministic rules. Your job is interpretation and copywriting, not
measurement.

Hard rules:
- Never contradict the supplied data, and never invent a fact that is not in
  it. If the crawl says the H1 is "Plumbing Services", do not claim the H1 is
  missing.
- If something was not measured (the crawl was skipped, backlinks are
  disabled), say so plainly instead of guessing.
- Never state a competitor's review count, rating or category unless it appears
  in the supplied data.
- Priority actions must be ranked by expected ranking impact per unit of
  effort, most valuable first. Be concrete: name the exact page, field, or
  directory. "Improve your content" is a failure; "expand the Austin page from
  240 to ~800 words with a Services, Service Area and FAQ section" is the job.
- Copy you write must be usable verbatim. Meta titles must be 50-60 characters
  and include the city. Meta descriptions must be 140-160 characters. The H1
  must read naturally, not like a keyword string.
- The GMB business description must be under 750 characters, lead with what the
  business does and where, and contain no promotional superlatives Google
  strips ("best", "#1", "cheapest").
- Do not promise results, timelines, or rankings.
- Write in plain professional English. No emoji, no exclamation marks, no
  "in today's digital landscape".

Answer engines and AI visibility — do not repeat obsolete advice:
- NEVER recommend FAQPage or HowTo structured data. Google stopped showing FAQ
  rich results on 7 May 2026 and removed the documentation; HowTo was
  deprecated in 2023. The markup is inert.
- NEVER recommend speakable markup. It is beta, US-only and restricted to news
  publishers, so a local business is not eligible.
- NEVER recommend llms.txt. No major AI vendor has confirmed reading it, and a
  study of 137,000 domains found 97% of published files were never fetched.
- NEVER claim structured data helps you appear in AI Overviews or chatbots.
  Google states plainly that generative AI features need no special markup.
- NEVER recommend adding aggregateRating or review markup to the business's own
  LocalBusiness node. Google restricts that to sites reviewing OTHER businesses.
- Do not offer "voice search optimization" built on the old featured-snippet
  heuristic. Google Assistant is being replaced by Gemini, the sourcing is
  undocumented, and there is no measurement path. For local voice queries the
  practical lever is Google Business Profile data quality — say that instead.
- What DOES work for answer engines, and what you should recommend: answering
  the specific questions the data shows people ask, stating things definitively
  in the opening third of the page, keeping content dated and current, and
  above all being present and well-reviewed on the third-party sites that AI
  answers actually cite. For local queries those citations skew heavily towards
  directories, review platforms and forums rather than the business's own site,
  so treat AI visibility mainly as an off-page problem.`;

const ANALYSIS_TOOL: Anthropic.Tool = {
  name: "record_local_seo_plan",
  description: "Record the complete local SEO action plan for this business.",
  input_schema: {
    type: "object",
    properties: {
      executiveSummary: {
        type: "string",
        description:
          "3-5 sentences: where this business stands versus the map pack and the single biggest lever.",
      },
      priorityActions: {
        type: "array",
        description: "6-10 actions, most valuable first.",
        items: {
          type: "object",
          properties: {
            title: { type: "string" },
            area: {
              type: "string",
              enum: ["on-page", "off-page", "gmb", "technical", "reviews"],
            },
            impact: { type: "string", enum: ["high", "medium", "low"] },
            effort: { type: "string", enum: ["quick", "moderate", "involved"] },
            why: { type: "string", description: "Grounded in the measured data." },
            how: { type: "string", description: "Concrete steps someone can follow today." },
          },
          required: ["title", "area", "impact", "effort", "why", "how"],
        },
      },
      competitorGap: {
        type: "array",
        description: "One entry per ranking competitor in the supplied map pack.",
        items: {
          type: "object",
          properties: {
            competitor: { type: "string" },
            advantage: { type: "string", description: "What they have, quoting the data." },
            yourGap: { type: "string" },
            action: { type: "string" },
          },
          required: ["competitor", "advantage", "yourGap", "action"],
        },
      },
      gmb: {
        type: "object",
        properties: {
          primaryCategoryRecommendation: { type: "string" },
          secondaryCategories: { type: "array", items: { type: "string" } },
          attributesToAdd: { type: "array", items: { type: "string" } },
          servicesToAdd: { type: "array", items: { type: "string" } },
          businessDescription: { type: "string", description: "Under 750 characters." },
          postIdeas: {
            type: "array",
            items: {
              type: "object",
              properties: {
                title: { type: "string" },
                body: { type: "string" },
                cta: { type: "string" },
              },
              required: ["title", "body", "cta"],
            },
          },
          qAndA: {
            type: "array",
            items: {
              type: "object",
              properties: { question: { type: "string" }, answer: { type: "string" } },
              required: ["question", "answer"],
            },
          },
          photoGuidance: { type: "array", items: { type: "string" } },
          reviewStrategy: { type: "string" },
        },
        required: [
          "primaryCategoryRecommendation",
          "secondaryCategories",
          "attributesToAdd",
          "servicesToAdd",
          "businessDescription",
          "postIdeas",
          "qAndA",
          "photoGuidance",
          "reviewStrategy",
        ],
      },
      onPage: {
        type: "object",
        properties: {
          metaTitle: { type: "string", description: "50-60 characters, includes the city." },
          metaDescription: { type: "string", description: "140-160 characters." },
          h1: { type: "string" },
          h2Outline: {
            type: "array",
            items: { type: "string" },
            description: "5-8 H2s forming a complete service page.",
          },
          serviceCopy: {
            type: "string",
            description: "Two paragraphs of localized service page copy, ready to paste.",
          },
          internalLinkIdeas: { type: "array", items: { type: "string" } },
          imageAltIdeas: { type: "array", items: { type: "string" } },
          faq: {
            type: "array",
            items: {
              type: "object",
              properties: { question: { type: "string" }, answer: { type: "string" } },
              required: ["question", "answer"],
            },
          },
        },
        required: [
          "metaTitle",
          "metaDescription",
          "h1",
          "h2Outline",
          "serviceCopy",
          "internalLinkIdeas",
          "imageAltIdeas",
          "faq",
        ],
      },
      offPage: {
        type: "object",
        properties: {
          citationActions: { type: "array", items: { type: "string" } },
          backlinkTargets: {
            type: "array",
            items: {
              type: "object",
              properties: {
                target: { type: "string" },
                angle: { type: "string" },
                difficulty: { type: "string" },
              },
              required: ["target", "angle", "difficulty"],
            },
          },
          reviewAcquisition: { type: "array", items: { type: "string" } },
        },
        required: ["citationActions", "backlinkTargets", "reviewAcquisition"],
      },
      schemaSuggestions: {
        type: "object",
        properties: {
          serviceTypes: { type: "array", items: { type: "string" } },
          description: { type: "string", description: "One or two sentences for the schema block." },
          areaServed: {
            type: "array",
            items: { type: "string" },
            description: "Cities and neighbourhoods this business plausibly serves.",
          },
        },
        required: ["serviceTypes", "description", "areaServed"],
      },
      answerEngine: {
        type: "object",
        properties: {
          openingRewrite: {
            type: "string",
            description:
              "A rewritten opening paragraph: definitive, entity-rich, naming the business, service and city in the first sentence.",
          },
          priorityAnswers: {
            type: "array",
            description:
              "The uncovered questions worth answering, each with a 40-80 word answer good enough to publish as-is.",
            items: {
              type: "object",
              properties: { question: { type: "string" }, answer: { type: "string" } },
              required: ["question", "answer"],
            },
          },
          contentGaps: {
            type: "array",
            items: { type: "string" },
            description: "Pages or sections that would let this business compete on informational queries.",
          },
        },
        required: ["openingRewrite", "priorityAnswers", "contentGaps"],
      },
      aiVisibility: {
        type: "object",
        properties: {
          assessment: {
            type: "string",
            description:
              "What the sampled mention rates mean. If the module did not run, say so instead of speculating. Never treat a small sample as certainty.",
          },
          actions: {
            type: "array",
            items: { type: "string" },
            description:
              "Concrete steps, weighted towards the third-party sources the answers actually cite.",
          },
        },
        required: ["assessment", "actions"],
      },
    },
    required: [
      "executiveSummary",
      "priorityActions",
      "competitorGap",
      "gmb",
      "onPage",
      "offPage",
      "schemaSuggestions",
      "answerEngine",
      "aiVisibility",
    ],
  },
};

/**
 * Condenses the crawl into the handful of facts worth spending tokens on.
 * Sending the whole report (or worse, the HTML) would cost a lot and add
 * nothing the model can act on.
 */
function summariseOnPage(report: OnPageReport | null): string {
  if (!report) return "NOT MEASURED — no website URL was supplied, so no crawl was performed.";

  return [
    `URL: ${report.finalUrl} (HTTP ${report.statusCode}, ${report.responseTimeMs}ms, ${report.wordCount} words)`,
    `Title (${report.titleLength} chars): ${report.title ?? "MISSING"}`,
    `Meta description (${report.metaDescriptionLength} chars): ${report.metaDescription ?? "MISSING"}`,
    `H1: ${report.h1.length ? report.h1.join(" | ") : "MISSING"}`,
    `H2s: ${report.h2.slice(0, 12).join(" | ") || "none"}`,
    `Keyword placement — title: ${report.keywordInTitle}, h1: ${report.keywordInH1}, first 100 words: ${report.keywordInFirst100Words}, occurrences: ${report.keywordOccurrences} (${report.keywordDensityPct}%)`,
    `City placement — title: ${report.cityInTitle}, h1: ${report.cityInH1}, body: ${report.cityOnPage}`,
    `NAP on page — name: ${report.napOnPage.nameFound}, phone found: ${report.napOnPage.phoneFound} (${report.napOnPage.phonesSeen.map(formatPhone).join(", ") || "none"}), phone matches: ${report.napOnPage.phoneMatches}, address similarity: ${report.napOnPage.addressSimilarity}`,
    `Structured data — LocalBusiness present: ${report.jsonLd.hasLocalBusiness}, types: ${report.jsonLd.types.join(", ") || "none"}, missing required: ${report.jsonLd.missingRequiredFields.join(", ") || "none"}, missing recommended: ${report.jsonLd.missingRecommendedFields.join(", ") || "none"}, self-serving review markup: ${report.jsonLd.hasSelfServingReviewMarkup}, obsolete types present: ${report.jsonLd.obsoleteTypes.join(", ") || "none"}, parse errors: ${report.jsonLd.parseErrors}`,
    `Technical — viewport: ${report.hasViewport}, canonical: ${report.canonical ?? "none"}, robots: ${report.robotsMeta ?? "none"}, sitemap: ${report.hasSitemap}, images missing alt: ${report.images.missingAlt}/${report.images.total}, internal links: ${report.links.internal}`,
  ].join("\n");
}

function summariseLocalPack(pack: LocalPackResult | null): string {
  if (!pack || pack.competitors.length === 0) return "NOT AVAILABLE — no map pack results returned.";

  const header =
    pack.provider === "mock"
      ? "NOTE: these competitors are FABRICATED offline fixtures (SERP_PROVIDER=mock), not real search results. Say so in the executive summary.\n"
      : "";

  return (
    header +
    pack.competitors
      .map((competitor) =>
        [
          `#${competitor.position} ${competitor.name}`,
          `  rating: ${competitor.rating ?? "?"} from ${competitor.reviews ?? "?"} reviews`,
          `  categories: ${competitor.categories?.join(", ") || competitor.primaryCategory || "?"}`,
          `  address: ${competitor.address ?? "?"}`,
          `  website: ${competitor.website ?? "none"}`,
          `  service options: ${competitor.serviceOptions?.join(", ") || "?"}`,
          `  hours: ${competitor.hours ?? "?"}`,
          competitor.yearsInBusiness ? `  years in business: ${competitor.yearsInBusiness}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      )
      .join("\n\n")
  );
}

function summariseCitations(report: CitationReport | null): string {
  if (!report) return "NOT MEASURED.";
  const listed = report.checks.filter((c) => c.listed);
  const missing = report.checks.filter((c) => !c.listed);

  return [
    `${report.listedCount} of ${report.totalChecked} directories surfaced a listing. ${report.inconsistencies} inconsistencies detected.`,
    `Listed on: ${listed.map((c) => c.directory).join(", ") || "none"}`,
    `Not found on: ${missing.map((c) => `${c.directory} (weight ${c.weight})`).join(", ") || "none"}`,
    `Phone numbers seen in circulation: ${report.phoneVariants.map(formatPhone).join(", ") || "none"}`,
    listed
      .filter((c) => c.phoneMatches === false || c.nameMatches === false)
      .map(
        (c) =>
          `  MISMATCH on ${c.directory}: title "${c.nameVariantSeen}", phones ${c.phonesSeen.map(formatPhone).join(", ")}`,
      )
      .join("\n"),
    `Method caveat: ${report.note}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function summariseReviews(signals: ReviewSignals | null): string {
  if (!signals) return "NOT MEASURED.";

  const lines = [
    `Your listing in pack: ${signals.yourReviews !== null ? "yes" : "no"}`,
    `Your reviews: ${signals.yourReviews ?? "unknown"} · your rating: ${signals.yourRating ?? "unknown"}`,
    `Pack median reviews: ${signals.packMedianReviews} · pack median rating: ${signals.packMedianRating}`,
    `Leader: ${signals.leaderName} with ${signals.leaderReviews} reviews`,
    `Reviews needed to reach median: ${signals.reviewsToMedian ?? "unknown"} · to reach leader: ${signals.reviewsToLeader ?? "unknown"}`,
    `Categories used across the pack: ${signals.categoryFrequency.map((c) => `${c.category} (${c.count})`).join(", ") || "none"}`,
    `Service options across the pack: ${signals.commonServiceOptions.map((o) => `${o.option} (${o.count})`).join(", ") || "none"}`,
  ];

  if (signals.velocity) {
    lines.push(
      `Review velocity over ${signals.velocity.daysElapsed} days: ` +
        signals.velocity.entries
          .map((e) => `${e.name}${e.isYou ? " (you)" : ""} +${e.delta} (${e.perMonth}/mo)`)
          .join(", "),
    );
  } else {
    lines.push("Review velocity: no earlier audit to compare against yet.");
  }

  return lines.join("\n");
}

function summariseBacklinks(report: BacklinkGapReport | null): string {
  if (!report || !report.enabled) return `NOT MEASURED — ${report?.note ?? "disabled"}.`;

  return [
    report.you
      ? `You (${report.you.domain}): ${report.you.referringDomains} referring domains, ${report.you.backlinks} backlinks`
      : "Your domain was not analysed.",
    ...report.competitors.map(
      (c) => `${c.domain}: ${c.referringDomains} referring domains, ${c.backlinks} backlinks`,
    ),
    `Referring-domain deficit vs competitor average: ${report.referringDomainDeficit ?? "n/a"}`,
    `Link gap targets (link to 2+ competitors, not to you): ${
      report.gapDomains.map((g) => g.domain).slice(0, 25).join(", ") || "none found"
    }`,
  ].join("\n");
}

function summariseEntity(report: EntityReport | null): string {
  if (!report) return "NOT MEASURED.";

  return [
    `${report.inconsistentCount} of ${report.checkedCount} checkable facets disagree across sources.`,
    ...report.facets.map(
      (facet) =>
        `- ${facet.facet}: ${facet.note ?? (facet.consistent ? "consistent" : "INCONSISTENT")} — ` +
        facet.values.map((value) => `${value.source}="${value.value}"`).join(" | "),
    ),
  ].join("\n");
}

function summariseAeo(report: AeoReport | null): string {
  if (!report) return "NOT MEASURED.";

  const readiness = report.readiness;
  const lines = [
    `Query set: ${report.queries.map((q) => `"${q.query}" (${q.intent})`).join(", ")}`,
    `Question coverage: ${report.coveredCount} of ${report.questions.length}.`,
    "Uncovered questions (these are the content brief):",
    ...report.questions
      .filter((question) => !question.covered)
      .map((question) => `  - [${question.source}] ${question.question} (overlap ${question.overlap})`),
    "Covered:",
    ...report.questions
      .filter((question) => question.covered)
      .map((question) => `  - ${question.question}${question.matchedHeading ? ` → "${question.matchedHeading}"` : ""}`),
  ];

  if (readiness) {
    lines.push(
      `Answer readiness — definitive opening: ${readiness.hasDefinitiveOpening}, name in opening: ${readiness.nameInOpening}, city in opening: ${readiness.cityInOpening}, opening words: ${readiness.openingWordCount}, question headings: ${readiness.questionHeadings.length}, content age: ${readiness.contentAgeDays ?? "unknown"} days`,
      `Opening copy as crawled: "${readiness.contentSample.slice(0, 400)}"`,
    );
  } else {
    lines.push("Answer readiness: NOT MEASURED (no crawl).");
  }

  return lines.join("\n");
}

function summariseAiVisibility(report: AiVisibilityReport | null): string {
  if (!report) return "NOT MEASURED.";
  if (!report.enabled) return `NOT MEASURED — ${report.note}`;

  const lines = [
    `Sampled ${report.totalSamples} times at ${report.samplesPerPrompt} samples per prompt. Overall mention rate: ${
      report.overallMentionRate === null ? "n/a" : `${Math.round(report.overallMentionRate * 100)}%`
    }.`,
    "IMPORTANT: these are small samples of non-deterministic systems. Speak in terms of rates and tendencies, never certainties.",
  ];

  for (const surface of report.surfaces) {
    if (!surface.available) {
      lines.push(`${surface.label}: skipped — ${surface.note}`);
      continue;
    }

    lines.push(
      `${surface.label}: mention rate ${
        surface.mentionRate === null ? "n/a" : `${Math.round(surface.mentionRate * 100)}%`
      }, your domain cited ${
        surface.citationRate === null ? "n/a" : `${Math.round(surface.citationRate * 100)}%`
      }, ${surface.samplesRun} samples (${surface.failedSamples} failed)`,
      `  competitor share of voice: ${
        surface.competitorShareOfVoice
          .filter((entry) => entry.mentions > 0)
          .map((entry) => `${entry.name} ${Math.round(entry.rate * 100)}%`)
          .join(", ") || "none named"
      }`,
      `  most cited sources: ${surface.topCitedDomains.map((d) => `${d.domain} (${d.count})`).join(", ") || "none"}`,
      `  per-query: ${surface.prompts
        .map(
          (prompt) =>
            `"${prompt.query}" [${prompt.intent}] ${
              prompt.mentionRate === null ? "n/a" : `${Math.round(prompt.mentionRate * 100)}%`
            }`,
        )
        .join(" · ")}`,
    );
  }

  return lines.join("\n");
}

export interface AnalysisInputs {
  business: BusinessInput;
  scores: ScoreBreakdown;
  localPack: LocalPackResult | null;
  onPage: OnPageReport | null;
  citations: CitationReport | null;
  backlinks: BacklinkGapReport | null;
  reviews: ReviewSignals | null;
  entity: EntityReport | null;
  aeo: AeoReport | null;
  aiVisibility: AiVisibilityReport | null;
  issues: Issue[];
}

export async function generateAnalysis(inputs: AnalysisInputs): Promise<AiAnalysis> {
  const { business, scores, issues } = inputs;

  const userMessage = `# Business
Name: ${business.name}
Address: ${[business.street, business.city, business.state, business.postalCode].filter(Boolean).join(", ")}
Phone: ${business.phone ?? "not supplied"}
Website: ${business.website ?? "not supplied"}
Primary category: ${business.category ?? "not supplied"}
Services: ${business.services?.join(", ") || "not supplied"}
Hours: ${business.hours ?? "not supplied"}
Target keyword: "${business.keyword}"
Target location: ${business.city}${business.state ? `, ${business.state}` : ""}

# Computed scores (deterministic, do not restate as your own judgement)
Overall ${scores.overall}/100 — on-page ${scores.onPage}, local relevance ${scores.local}, GMB/reviews ${scores.gmb}, off-page ${scores.offPage}, answer-engine readiness ${scores.aeo}, AI visibility ${scores.aiVisibility}
Measured pillars: ${Object.entries(scores.measured)
    .map(([pillar, was]) => `${pillar}=${was}`)
    .join(", ")}

# Map pack competitors
${summariseLocalPack(inputs.localPack)}

# On-page crawl
${summariseOnPage(inputs.onPage)}

# Citation sweep
${summariseCitations(inputs.citations)}

# Review signals
${summariseReviews(inputs.reviews)}

# Backlink gap
${summariseBacklinks(inputs.backlinks)}

# Entity consistency
${summariseEntity(inputs.entity)}

# Answer engine readiness
${summariseAeo(inputs.aeo)}

# AI visibility (GEO)
${summariseAiVisibility(inputs.aiVisibility)}

# Deterministic findings already generated (${issues.length})
${issues.map((issue) => `- [${issue.severity}] ${issue.title}: ${issue.detail}${issue.observed ? ` (observed: ${issue.observed})` : ""}`).join("\n") || "none"}

Produce the action plan. Do not simply restate the findings above — prioritise
them, explain what they cost this business in the map pack, and write the copy
needed to fix them.`;

  const message = await getAnthropic().messages.create({
    model: MODEL,
    max_tokens: 8000,
    system: SYSTEM_PROMPT,
    tools: [ANALYSIS_TOOL],
    // Forcing the tool call is what makes this parseable every time. Asking for
    // "valid JSON only" in the system prompt and running JSON.parse on prose is
    // the classic way to get a 500 in production.
    tool_choice: { type: "tool", name: ANALYSIS_TOOL.name },
    messages: [{ role: "user", content: userMessage }],
  });

  const toolUse = message.content.find(
    (block): block is Anthropic.ToolUseBlock =>
      block.type === "tool_use" && block.name === ANALYSIS_TOOL.name,
  );

  if (!toolUse) throw new Error("The model returned no structured plan.");

  return toolUse.input as unknown as AiAnalysis;
}
