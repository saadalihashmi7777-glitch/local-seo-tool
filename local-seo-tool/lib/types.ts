/**
 * Central domain model. Everything the pipeline produces lands in an
 * AuditResult, which is what gets persisted and what the UI renders.
 */

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

export interface BusinessInput {
  name: string;
  street?: string;
  city: string;
  state?: string;
  postalCode?: string;
  country?: string;
  phone?: string;
  website?: string;
  /** Primary Google Business Profile category, e.g. "Plumber". */
  category?: string;
  /** Services you offer, used for schema and service-page copy. */
  services?: string[];
  /** Free-text hours, e.g. "Mo-Fr 08:00-18:00". */
  hours?: string;
  keyword: string;
}

// ---------------------------------------------------------------------------
// SERP
// ---------------------------------------------------------------------------

export interface LocalCompetitor {
  position: number;
  name: string;
  placeId?: string;
  rating?: number;
  reviews?: number;
  primaryCategory?: string;
  categories?: string[];
  address?: string;
  phone?: string;
  website?: string;
  domain?: string;
  hours?: string;
  serviceOptions?: string[];
  description?: string;
  yearsInBusiness?: string;
}

export interface LocalPackResult {
  provider: string;
  query: string;
  location: string;
  fetchedAt: string;
  competitors: LocalCompetitor[];
}

export interface WebResult {
  position: number;
  title: string;
  link: string;
  domain: string;
  snippet: string;
}

// ---------------------------------------------------------------------------
// On-page
// ---------------------------------------------------------------------------

export interface JsonLdSummary {
  types: string[];
  hasLocalBusiness: boolean;
  /**
   * Google requires only `name` and `address` on a LocalBusiness node.
   * Everything else is a recommendation, so the two are tracked separately
   * rather than lumped into one scary "missing fields" list.
   * https://developers.google.com/search/docs/appearance/structured-data/local-business
   */
  missingRequiredFields: string[];
  missingRecommendedFields: string[];
  /**
   * True when the page marks up its own reviews or aggregateRating on its own
   * LocalBusiness node. Google's docs restrict these to sites that capture
   * reviews *about other businesses*, so this is a problem to flag, not a win.
   */
  hasSelfServingReviewMarkup: boolean;
  /** Schema types present that Google no longer supports (FAQPage, HowTo). */
  obsoleteTypes: string[];
  parseErrors: number;
}

/**
 * Signals that decide whether an answer engine can lift a usable answer off
 * the page. Grounded in published research rather than folklore: Kevin Indig's
 * analysis of 1.2M ChatGPT responses found 44.2% of citations come from the
 * first 30% of a page, and Ahrefs found AI-cited content averages 25.7%
 * fresher than traditionally-ranked content.
 */
export interface AnswerReadiness {
  /** Headings phrased as questions — the shape answer engines lift from. */
  questionHeadings: string[];
  /** Word count of the opening third, where citations concentrate. */
  openingWordCount: number;
  /** First ~1200 characters of body copy, used for question-coverage matching. */
  contentSample: string;
  /** Does the opening state who/what/where plainly, rather than warming up? */
  hasDefinitiveOpening: boolean;
  /** Is the business name in the opening third? */
  nameInOpening: boolean;
  /** Is the city in the opening third? */
  cityInOpening: boolean;
  publishedDate: string | null;
  modifiedDate: string | null;
  /** Days since the most recent of the two dates, when either was found. */
  contentAgeDays: number | null;
}

export interface OnPageReport {
  url: string;
  finalUrl: string;
  statusCode: number;
  fetchedAt: string;
  responseTimeMs: number;
  htmlBytes: number;

  title: string | null;
  titleLength: number;
  metaDescription: string | null;
  metaDescriptionLength: number;
  canonical: string | null;
  robotsMeta: string | null;
  lang: string | null;
  hasViewport: boolean;
  openGraph: { title?: string; description?: string; image?: string };

  h1: string[];
  h2: string[];
  h3: string[];

  wordCount: number;
  images: { total: number; missingAlt: number };
  links: { internal: number; external: number; nofollow: number };

  jsonLd: JsonLdSummary;

  /** Deterministic keyword / location placement checks. */
  keywordInTitle: boolean;
  keywordInH1: boolean;
  keywordInMetaDescription: boolean;
  keywordInFirst100Words: boolean;
  keywordOccurrences: number;
  keywordDensityPct: number;
  cityInTitle: boolean;
  cityInH1: boolean;
  cityOnPage: boolean;

  /** NAP as it actually appears in the HTML. */
  napOnPage: {
    phoneFound: boolean;
    phoneMatches: boolean | null;
    phonesSeen: string[];
    addressFound: boolean;
    addressSimilarity: number | null;
    nameFound: boolean;
  };

  hasSitemap: boolean | null;
  hasRobotsTxt: boolean | null;

  answerReadiness: AnswerReadiness;

  /** Deterministic findings, produced without the model. */
  issues: Issue[];
}

export type Severity = "critical" | "warning" | "info" | "pass";

export interface Issue {
  severity: Severity;
  area: "on-page" | "technical" | "local" | "off-page" | "gmb" | "aeo" | "ai-visibility" | "entity";
  title: string;
  detail: string;
  /** What was actually observed, so nothing here is a guess. */
  observed?: string;
}

// ---------------------------------------------------------------------------
// Off-page
// ---------------------------------------------------------------------------

export interface CitationCheck {
  directory: string;
  domain: string;
  /** Did the business surface on this directory in the SERP sweep? */
  listed: boolean;
  url?: string;
  title?: string;
  snippet?: string;
  /** Phone numbers spotted in the snippet, normalised to 10 digits. */
  phonesSeen: string[];
  phoneMatches: boolean | null;
  nameVariantSeen?: string;
  nameMatches: boolean | null;
  /** Higher = fix this one first. */
  weight: number;
}

export interface CitationReport {
  checkedAt: string;
  queriesUsed: number;
  listedCount: number;
  totalChecked: number;
  inconsistencies: number;
  checks: CitationCheck[];
  /** Distinct phone numbers found anywhere in the sweep. */
  phoneVariants: string[];
  note: string;
}

export interface BacklinkProfile {
  domain: string;
  referringDomains: number;
  backlinks: number;
  rank?: number;
  /** Sample of referring domains, used for the gap set-difference. */
  topReferrers: string[];
}

export interface BacklinkGapReport {
  enabled: boolean;
  checkedAt?: string;
  you?: BacklinkProfile;
  competitors: BacklinkProfile[];
  /** Domains linking to at least two competitors but not to you. */
  gapDomains: { domain: string; linksToCompetitors: string[] }[];
  referringDomainDeficit?: number;
  note: string;
}

export interface ReviewSignals {
  yourReviews: number | null;
  yourRating: number | null;
  packMedianReviews: number;
  packMedianRating: number;
  leaderReviews: number;
  leaderName: string;
  /** Reviews needed to match the pack median and the pack leader. */
  reviewsToMedian: number | null;
  reviewsToLeader: number | null;
  ratingGapToMedian: number | null;
  /** Populated only when a previous audit exists for the same keyword+city. */
  velocity: ReviewVelocity | null;
  categoryFrequency: { category: string; count: number }[];
  commonServiceOptions: { option: string; count: number }[];
}

export interface ReviewVelocity {
  comparedToAuditAt: string;
  daysElapsed: number;
  entries: {
    name: string;
    isYou: boolean;
    previousReviews: number;
    currentReviews: number;
    delta: number;
    perMonth: number;
  }[];
  note: string;
}

// ---------------------------------------------------------------------------
// Entity consistency
// ---------------------------------------------------------------------------

/** One value for a facet, and where it came from. */
export interface EntityValue {
  source: string;
  value: string;
}

export interface EntityFacet {
  facet: string;
  values: EntityValue[];
  consistent: boolean;
  /** Set when the facet could not be checked because a source was missing. */
  note?: string;
}

export interface EntityReport {
  checkedAt: string;
  facets: EntityFacet[];
  inconsistentCount: number;
  checkedCount: number;
  note: string;
}

// ---------------------------------------------------------------------------
// AEO — answer engine readiness
// ---------------------------------------------------------------------------

export type QueryIntent = "local" | "hybrid" | "informational" | "branded";

export interface IntentQuery {
  query: string;
  intent: QueryIntent;
  /** Why this variant is in the set, shown in the UI. */
  rationale: string;
}

export interface QuestionCoverage {
  question: string;
  /** Where the question came from. */
  source: "people-also-ask" | "generated";
  covered: boolean;
  /** 0–1 token overlap between the question and the page copy. */
  overlap: number;
  /** Heading on the page that best matches, when there is one. */
  matchedHeading?: string;
}

export interface AeoReport {
  checkedAt: string;
  queries: IntentQuery[];
  questions: QuestionCoverage[];
  coveredCount: number;
  /** Present only when a crawl ran. */
  readiness: AnswerReadiness | null;
  paaQueriesUsed: number;
  note: string;
}

// ---------------------------------------------------------------------------
// GEO — visibility inside AI answers
// ---------------------------------------------------------------------------

export type AiSurfaceName = "ai-overview" | "claude" | "perplexity" | "chatgpt";

export interface AiCitation {
  url: string;
  domain: string;
  title?: string;
}

/** One run of one prompt against one surface. */
export interface AiSample {
  index: number;
  ok: boolean;
  error?: string;
  /** Trimmed — the full answer is not worth storing for every sample. */
  answerExcerpt: string;
  citations: AiCitation[];
  mentionedYou: boolean;
  citedYourDomain: boolean;
  competitorsMentioned: string[];
  latencyMs: number;
}

export interface AiPromptResult {
  query: string;
  intent: QueryIntent;
  samples: AiSample[];
  successfulSamples: number;
  /**
   * Share of successful samples that named the business. Reported as a rate
   * because these systems are non-deterministic — a single draw is a coin
   * flip, not a measurement.
   */
  mentionRate: number | null;
  citationRate: number | null;
}

export interface AiSurfaceResult {
  surface: AiSurfaceName;
  label: string;
  available: boolean;
  /** Why it was skipped, when it was. */
  note: string;
  prompts: AiPromptResult[];
  mentionRate: number | null;
  citationRate: number | null;
  samplesRun: number;
  failedSamples: number;
  topCitedDomains: { domain: string; count: number }[];
  competitorShareOfVoice: { name: string; mentions: number; rate: number }[];
}

export interface AiVisibilityReport {
  enabled: boolean;
  checkedAt?: string;
  samplesPerPrompt: number;
  surfaces: AiSurfaceResult[];
  overallMentionRate: number | null;
  totalSamples: number;
  /** Rough, based on published per-call prices. Not a bill. */
  estimatedCostUsd: number;
  note: string;
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

export interface ScoreBreakdown {
  overall: number;
  onPage: number;
  local: number;
  offPage: number;
  gmb: number;
  /**
   * Which pillars actually ran. A pillar that was skipped scores 0, which is
   * not the same thing as scoring badly — the UI and the history table need to
   * tell those apart, and the overall score excludes anything unmeasured.
   */
  aeo: number;
  aiVisibility: number;
  measured: {
    onPage: boolean;
    local: boolean;
    gmb: boolean;
    offPage: boolean;
    aeo: boolean;
    aiVisibility: boolean;
  };
  /** Every point that moved a score, so the number is auditable. */
  components: { area: string; label: string; earned: number; possible: number }[];
}

// ---------------------------------------------------------------------------
// Model output
// ---------------------------------------------------------------------------

export interface PriorityAction {
  title: string;
  area: "on-page" | "off-page" | "gmb" | "technical" | "reviews";
  impact: "high" | "medium" | "low";
  effort: "quick" | "moderate" | "involved";
  why: string;
  how: string;
}

export interface CompetitorGapItem {
  competitor: string;
  advantage: string;
  yourGap: string;
  action: string;
}

export interface GmbPlan {
  primaryCategoryRecommendation: string;
  secondaryCategories: string[];
  attributesToAdd: string[];
  servicesToAdd: string[];
  businessDescription: string;
  postIdeas: { title: string; body: string; cta: string }[];
  qAndA: { question: string; answer: string }[];
  photoGuidance: string[];
  reviewStrategy: string;
}

export interface OnPagePlan {
  metaTitle: string;
  metaDescription: string;
  h1: string;
  h2Outline: string[];
  serviceCopy: string;
  internalLinkIdeas: string[];
  imageAltIdeas: string[];
  faq: { question: string; answer: string }[];
}

export interface OffPagePlan {
  citationActions: string[];
  backlinkTargets: { target: string; angle: string; difficulty: string }[];
  reviewAcquisition: string[];
}

export interface AiAnalysis {
  executiveSummary: string;
  priorityActions: PriorityAction[];
  competitorGap: CompetitorGapItem[];
  gmb: GmbPlan;
  onPage: OnPagePlan;
  offPage: OffPagePlan;
  /** Extra schema fields the model suggests; the JSON-LD itself is built in code. */
  schemaSuggestions: { serviceTypes: string[]; description: string; areaServed: string[] };
  /** Answer-engine plan: the questions worth answering and how to open the page. */
  answerEngine: {
    openingRewrite: string;
    priorityAnswers: { question: string; answer: string }[];
    contentGaps: string[];
  };
  /** What to do about visibility inside AI answers. */
  aiVisibility: { assessment: string; actions: string[] };
}

// ---------------------------------------------------------------------------
// Result envelope
// ---------------------------------------------------------------------------

export interface AuditResult {
  id: string;
  createdAt: string;
  input: BusinessInput;
  scores: ScoreBreakdown;
  localPack: LocalPackResult | null;
  onPage: OnPageReport | null;
  citations: CitationReport | null;
  backlinks: BacklinkGapReport | null;
  reviews: ReviewSignals | null;
  entity: EntityReport | null;
  aeo: AeoReport | null;
  aiVisibility: AiVisibilityReport | null;
  schema: string;
  ai: AiAnalysis | null;
  issues: Issue[];
  warnings: string[];
  timings: Record<string, number>;
}

export interface AuditSummaryRow {
  id: string;
  createdAt: string;
  businessName: string;
  city: string;
  keyword: string;
  overall: number;
  /** null means the pillar was not measured on that run. */
  onPage: number | null;
  local: number | null;
  gmb: number | null;
  offPage: number | null;
  aeo: number | null;
  aiVisibility: number | null;
}

// ---------------------------------------------------------------------------
// Streaming protocol
// ---------------------------------------------------------------------------

export type AuditEvent =
  | { type: "progress"; step: string; message: string; done?: boolean }
  | { type: "warning"; message: string }
  | { type: "result"; data: AuditResult }
  | { type: "error"; message: string };

export const SEVERITY_STYLES: Record<Severity, { label: string; text: string; bg: string }> = {
  critical: { label: "Critical", text: "text-rose-300", bg: "bg-rose-500/10" },
  warning: { label: "Warning", text: "text-amber-300", bg: "bg-amber-500/10" },
  info: { label: "Info", text: "text-sky-300", bg: "bg-sky-500/10" },
  pass: { label: "Pass", text: "text-emerald-300", bg: "bg-emerald-500/10" },
};
