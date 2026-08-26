import type {
  AeoReport,
  BusinessInput,
  Issue,
  IntentQuery,
  OnPageReport,
  QuestionCoverage,
} from "./types";
import type { SerpProvider } from "./serp";
import { isoNow, unique } from "./utils";

/**
 * Answer Engine Optimization.
 *
 * Deliberately narrower than the usual "AEO checklist", because most of that
 * checklist is dead:
 *
 *   - FAQPage rich results stopped appearing in Google Search on 7 May 2026
 *     and the documentation was deleted on 15 June 2026.
 *   - HowTo was deprecated in August 2023.
 *   - speakable is still beta, US-only and restricted to news publishers.
 *   - Google's AI optimization guide (July 2026) states plainly: "Structured
 *     data isn't required for generative AI search, and there's no special
 *     schema.org markup you need."
 *
 * So this module does not check for any of that. What it does instead is the
 * part the evidence supports: find the questions people actually ask around
 * this service, check whether the page answers them, and check whether the
 * page is shaped so an answer engine can lift something useful.
 *
 * The intent split matters more than any single number. Whitespark's study of
 * 540 local queries found pure local intent ("plumber near me") triggers an AI
 * Overview only ~15% of the time, while informational ("how long does an eye
 * exam take") hits ~92% and hybrid ("average cost of dental implants in
 * Phoenix") ~97%. That is where the opportunity is.
 */

const STOP_WORDS = new Set([
  "a", "an", "the", "and", "or", "but", "if", "of", "in", "on", "at", "to", "for", "with",
  "is", "are", "was", "were", "be", "been", "do", "does", "did", "how", "what", "why",
  "when", "where", "who", "which", "can", "should", "i", "my", "you", "your", "it", "its",
  "that", "this", "there", "near", "me", "from", "by", "as", "about", "much", "many",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2 && !STOP_WORDS.has(token));
}

/**
 * Builds the query set. Each variant is labelled with its intent so the report
 * can show why it is there and which surface it is likely to affect.
 */
export function buildIntentQueries(business: BusinessInput): IntentQuery[] {
  const { keyword, city, name } = business;
  const service = business.services?.[0] ?? keyword;

  return [
    {
      query: `best ${keyword} in ${city}`,
      intent: "local",
      rationale:
        "Pure local intent. Usually returns a map pack rather than an AI Overview — this is the classic ranking query.",
    },
    {
      query: `${keyword} near me`,
      intent: "local",
      rationale: "The canonical voice and mobile phrasing. Driven mostly by proximity and profile quality.",
    },
    {
      query: `how much does ${service} cost in ${city}`,
      intent: "hybrid",
      rationale:
        "Hybrid intent — a local qualifier on an informational question. The highest AI Overview trigger rate of any variant type.",
    },
    {
      query: `how do I choose a good ${keyword}`,
      intent: "informational",
      rationale:
        "Informational. Rarely returns a map pack, very often returns an AI Overview, and almost never cites a local business unless the content earns it.",
    },
    {
      query: `what should I look for when hiring a ${keyword}`,
      intent: "informational",
      rationale: "Where genuinely useful content can win a citation that a service page never would.",
    },
    {
      query: `${name} ${city}`,
      intent: "branded",
      rationale:
        "Branded. Tests whether answer engines recognise the business as an entity at all, and what they say about it.",
    },
  ];
}

export interface AeoOptions {
  business: BusinessInput;
  provider: SerpProvider;
  location: string;
  onPage: OnPageReport | null;
}

export async function runAeoAudit({
  business,
  provider,
  location,
  onPage,
}: AeoOptions): Promise<AeoReport> {
  const queries = buildIntentQueries(business);

  // People Also Ask is pulled for the two variants most likely to surface it —
  // one hybrid, one informational — rather than for all six, because each
  // query is a paid SERP call.
  const paaTargets = [
    queries.find((q) => q.intent === "hybrid"),
    queries.find((q) => q.intent === "informational"),
  ].filter((entry): entry is IntentQuery => Boolean(entry));

  const settled = await Promise.allSettled(
    paaTargets.map((target) =>
      provider.relatedQuestions({ query: target.query, location, limit: 10 }),
    ),
  );

  const mined = unique(
    settled
      .filter((r): r is PromiseFulfilledResult<string[]> => r.status === "fulfilled")
      .flatMap((r) => r.value),
  );

  const generated = [
    `How much does ${business.keyword} cost in ${business.city}?`,
    `How quickly can you get a ${business.keyword} in ${business.city}?`,
    `Are you licensed and insured?`,
    `What areas around ${business.city} do you serve?`,
  ];

  const allQuestions: { question: string; source: QuestionCoverage["source"] }[] = [
    ...mined.map((question) => ({ question, source: "people-also-ask" as const })),
    ...generated
      .filter((question) => !mined.some((m) => m.toLowerCase() === question.toLowerCase()))
      .map((question) => ({ question, source: "generated" as const })),
  ].slice(0, 20);

  const questions = allQuestions.map(({ question, source }) =>
    scoreCoverage(question, source, onPage),
  );

  return {
    checkedAt: isoNow(),
    queries,
    questions,
    coveredCount: questions.filter((q) => q.covered).length,
    readiness: onPage?.answerReadiness ?? null,
    paaQueriesUsed: paaTargets.length,
    note:
      "Question coverage is a token-overlap heuristic against the crawled copy, so treat it as a prompt to look rather than proof either way. " +
      "No FAQ, HowTo or speakable markup is checked: Google withdrew support for the first two and restricts the third to news publishers, " +
      "and its own guidance says generative AI features need no special markup.",
  };
}

/** Token overlap between a question and the page copy, plus a heading match. */
function scoreCoverage(
  question: string,
  source: QuestionCoverage["source"],
  onPage: OnPageReport | null,
): QuestionCoverage {
  if (!onPage) {
    return { question, source, covered: false, overlap: 0 };
  }

  const questionTokens = new Set(tokenize(question));
  if (questionTokens.size === 0) {
    return { question, source, covered: false, overlap: 0 };
  }

  const haystack = [
    onPage.answerReadiness.contentSample,
    onPage.h1.join(" "),
    onPage.h2.join(" "),
    onPage.h3.join(" "),
  ].join(" ");

  const pageTokens = new Set(tokenize(haystack));

  let hits = 0;
  for (const token of questionTokens) if (pageTokens.has(token)) hits++;
  const overlap = Number((hits / questionTokens.size).toFixed(2));

  // Find the heading that best matches, if any — more actionable than a score.
  const headings = [...onPage.h2, ...onPage.h3];
  let matchedHeading: string | undefined;
  let bestHeadingOverlap = 0;

  for (const heading of headings) {
    const headingTokens = new Set(tokenize(heading));
    if (headingTokens.size === 0) continue;
    let headingHits = 0;
    for (const token of questionTokens) if (headingTokens.has(token)) headingHits++;
    const score = headingHits / questionTokens.size;
    if (score > bestHeadingOverlap) {
      bestHeadingOverlap = score;
      matchedHeading = heading;
    }
  }

  return {
    question,
    source,
    overlap,
    covered: overlap >= 0.6 || bestHeadingOverlap >= 0.5,
    matchedHeading: bestHeadingOverlap >= 0.3 ? matchedHeading : undefined,
  };
}

export function buildAeoIssues(report: AeoReport, business: BusinessInput): Issue[] {
  const issues: Issue[] = [];

  const uncovered = report.questions.filter((question) => !question.covered);
  const uncoveredPaa = uncovered.filter((question) => question.source === "people-also-ask");

  if (uncoveredPaa.length > 0) {
    issues.push({
      severity: uncoveredPaa.length >= 4 ? "warning" : "info",
      area: "aeo",
      title: "Questions Google is already showing that your page does not answer",
      detail:
        "These came from People Also Ask on your own keyword, so there is demonstrated demand for them. Answering them in the page copy is what earns an answer-engine citation.",
      observed: uncoveredPaa
        .slice(0, 6)
        .map((question) => question.question)
        .join(" · "),
    });
  }

  if (report.readiness === null) {
    issues.push({
      severity: "info",
      area: "aeo",
      title: "Answer readiness not measured",
      detail: "No website URL was supplied, so there was no page to assess.",
    });
  }

  const informational = report.queries.filter((query) => query.intent === "informational");
  if (informational.length > 0 && report.coveredCount < report.questions.length / 2) {
    issues.push({
      severity: "info",
      area: "aeo",
      title: "Little informational content for the queries that trigger AI answers",
      detail: `Pure "near me" style queries mostly return a map pack, not an AI Overview. The informational and cost questions around ${business.keyword} are where AI answers actually appear — and where a service page with no supporting content cannot compete.`,
      observed: `${report.coveredCount} of ${report.questions.length} questions covered`,
    });
  }

  return issues;
}
