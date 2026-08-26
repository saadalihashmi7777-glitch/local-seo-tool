import type {
  AeoReport,
  AiVisibilityReport,
  BacklinkGapReport,
  CitationReport,
  EntityReport,
  OnPageReport,
  ReviewSignals,
  ScoreBreakdown,
} from "./types";
import { clamp } from "./utils";

/**
 * Scores are computed here, in code — never by the model.
 *
 * A language model asked to "score this out of 100" will hand you a different
 * number for identical input on a Tuesday. Since the whole value of tracking
 * audits over time is comparability, every point below comes from a
 * deterministic rule, and every rule is emitted in `components` so the number
 * can be taken apart.
 */

interface Component {
  area: string;
  label: string;
  earned: number;
  possible: number;
}

class Scorer {
  private components: Component[] = [];

  add(area: string, label: string, earned: number, possible: number): void {
    this.components.push({ area, label, earned: clamp(earned, 0, possible), possible });
  }

  /** Awards full marks when the condition holds, zero otherwise. */
  test(area: string, label: string, condition: boolean, possible: number): void {
    this.add(area, label, condition ? possible : 0, possible);
  }

  scoreFor(area: string): number {
    const relevant = this.components.filter((component) => component.area === area);
    const possible = relevant.reduce((sum, component) => sum + component.possible, 0);
    if (possible === 0) return 0;
    const earned = relevant.reduce((sum, component) => sum + component.earned, 0);
    return Math.round((earned / possible) * 100);
  }

  measured(area: string): boolean {
    return this.components.some((component) => component.area === area);
  }

  all(): Component[] {
    return this.components;
  }
}

export interface ScoreInputs {
  onPage: OnPageReport | null;
  citations: CitationReport | null;
  backlinks: BacklinkGapReport | null;
  reviews: ReviewSignals | null;
  aeo?: AeoReport | null;
  aiVisibility?: AiVisibilityReport | null;
  entity?: EntityReport | null;
}

export function computeScores({
  onPage,
  citations,
  backlinks,
  reviews,
  aeo,
  aiVisibility,
  entity,
}: ScoreInputs): ScoreBreakdown {
  const scorer = new Scorer();

  // --- on-page ------------------------------------------------------------
  if (onPage) {
    scorer.test("on-page", "Title tag present", Boolean(onPage.title), 8);
    scorer.test("on-page", "Keyword in title", onPage.keywordInTitle, 8);
    scorer.test(
      "on-page",
      "Title length within 25–60 characters",
      onPage.titleLength >= 25 && onPage.titleLength <= 60,
      4,
    );
    scorer.test("on-page", "Meta description present", Boolean(onPage.metaDescription), 5);
    scorer.test(
      "on-page",
      "Meta description within 70–160 characters",
      onPage.metaDescriptionLength >= 70 && onPage.metaDescriptionLength <= 160,
      3,
    );
    scorer.test("on-page", "Exactly one H1", onPage.h1.length === 1, 6);
    scorer.test("on-page", "Keyword in H1", onPage.keywordInH1, 6);
    scorer.test("on-page", "Subheadings present", onPage.h2.length >= 2, 4);

    const depth = onPage.wordCount >= 800 ? 10 : onPage.wordCount >= 600 ? 8 : onPage.wordCount >= 300 ? 4 : 0;
    scorer.add("on-page", "Content depth", depth, 10);

    scorer.test("on-page", "Keyword in opening 100 words", onPage.keywordInFirst100Words, 4);
    scorer.test("on-page", "Keyword density under 4%", onPage.keywordDensityPct <= 4, 3);
    scorer.test(
      "on-page",
      "All images have alt text",
      onPage.images.total === 0 || onPage.images.missingAlt === 0,
      4,
    );
    scorer.test("on-page", "At least 5 internal links", onPage.links.internal >= 5, 5);
    scorer.test("on-page", "Mobile viewport declared", onPage.hasViewport, 6);
    scorer.test("on-page", "Canonical tag present", Boolean(onPage.canonical), 3);
    scorer.test(
      "on-page",
      "Page is indexable",
      !onPage.robotsMeta || !/noindex/i.test(onPage.robotsMeta),
      10,
    );
    scorer.test("on-page", "Open Graph title set", Boolean(onPage.openGraph.title), 2);
    scorer.test("on-page", "Sitemap reachable", onPage.hasSitemap !== false, 3);
    scorer.test("on-page", "Server responded under 2.5s", onPage.responseTimeMs <= 2500, 3);

    // --- local relevance on the page --------------------------------------
    scorer.test("local", "City in title", onPage.cityInTitle, 12);
    scorer.test("local", "City in H1", onPage.cityInH1, 8);
    scorer.test("local", "City appears in body copy", onPage.cityOnPage, 8);
    scorer.test("local", "Phone number in page text", onPage.napOnPage.phoneFound, 10);
    scorer.test(
      "local",
      "Phone matches your NAP",
      onPage.napOnPage.phoneMatches !== false,
      10,
    );
    scorer.test("local", "Address present on page", onPage.napOnPage.addressFound, 10);
    scorer.test("local", "Business name on page", onPage.napOnPage.nameFound, 5);
    scorer.test("local", "LocalBusiness schema present", onPage.jsonLd.hasLocalBusiness, 15);

    // Required and recommended are weighted very differently: Google requires
    // only name and address, so a node missing those is broken, while one
    // missing priceRange is merely thin.
    scorer.test(
      "local",
      "Schema has both required properties",
      onPage.jsonLd.hasLocalBusiness && onPage.jsonLd.missingRequiredFields.length === 0,
      10,
    );
    const recommended = onPage.jsonLd.hasLocalBusiness
      ? clamp(7 - onPage.jsonLd.missingRecommendedFields.length, 0, 7)
      : 0;
    scorer.add("local", "Schema carries the recommended detail", recommended, 7);
    scorer.test("local", "Structured data parses cleanly", onPage.jsonLd.parseErrors === 0, 5);
    scorer.test(
      "local",
      "No self-serving review markup",
      !onPage.jsonLd.hasSelfServingReviewMarkup,
      4,
    );
  }

  // --- GMB / reviews ------------------------------------------------------
  if (reviews) {
    scorer.test("gmb", "Ranking in the local pack", reviews.yourReviews !== null, 20);

    if (reviews.yourReviews !== null) {
      const ratio =
        reviews.packMedianReviews > 0 ? reviews.yourReviews / reviews.packMedianReviews : 1;
      scorer.add("gmb", "Review count vs pack median", clamp(ratio, 0, 1) * 25, 25);

      if (reviews.yourRating !== null) {
        const ratingScore =
          reviews.packMedianRating > 0
            ? clamp(reviews.yourRating / reviews.packMedianRating, 0, 1) * 20
            : 20;
        scorer.add("gmb", "Rating vs pack median", ratingScore, 20);
        scorer.test("gmb", "Rating at or above 4.5", reviews.yourRating >= 4.5, 10);
      }

      const velocityEntry = reviews.velocity?.entries.find((entry) => entry.isYou);
      if (velocityEntry) {
        const fastest = reviews.velocity?.entries[0];
        const keepingUp = !fastest || velocityEntry.perMonth >= fastest.perMonth * 0.75;
        scorer.test("gmb", "Review velocity keeping pace", keepingUp, 15);
      }
    }

    scorer.test(
      "gmb",
      "Service options declared by the pack are common",
      reviews.commonServiceOptions.length > 0,
      5,
    );
  }

  // --- off-page -----------------------------------------------------------
  if (citations) {
    const totalWeight = citations.checks.reduce((sum, check) => sum + check.weight, 0);
    const earnedWeight = citations.checks
      .filter((check) => check.listed)
      .reduce((sum, check) => sum + check.weight, 0);

    scorer.add(
      "off-page",
      "Citation coverage, weighted by directory importance",
      totalWeight > 0 ? (earnedWeight / totalWeight) * 50 : 0,
      50,
    );

    const consistencyPenalty = clamp(citations.inconsistencies * 8, 0, 25);
    scorer.add("off-page", "NAP consistency across listings", 25 - consistencyPenalty, 25);

    scorer.test(
      "off-page",
      "Single phone number in circulation",
      citations.phoneVariants.length <= 1,
      10,
    );
  }

  if (backlinks?.enabled && backlinks.you) {
    const competitorMedian = backlinks.you.referringDomains + (backlinks.referringDomainDeficit ?? 0);
    const ratio = competitorMedian > 0 ? backlinks.you.referringDomains / competitorMedian : 1;
    scorer.add("off-page", "Referring domains vs competitors", clamp(ratio, 0, 1) * 15, 15);
  }

  // --- entity consistency -------------------------------------------------
  // Folded into local rather than given its own pillar: a business whose name
  // and phone disagree across sources has a local problem, not a separate one.
  if (entity && entity.checkedCount > 0) {
    const consistent = entity.checkedCount - entity.inconsistentCount;
    scorer.add(
      "local",
      "Entity details agree across sources",
      (consistent / entity.checkedCount) * 12,
      12,
    );
  }

  // --- AEO ----------------------------------------------------------------
  // Gated on the crawl. Without a page, every question is trivially
  // "uncovered" and the pillar would score 0 — which reads as a failing grade
  // rather than as "there was nothing to check".
  if (aeo?.readiness) {
    const readiness = aeo.readiness;

    if (aeo.questions.length > 0) {
      const paa = aeo.questions.filter((question) => question.source === "people-also-ask");
      const pool = paa.length > 0 ? paa : aeo.questions;
      const covered = pool.filter((question) => question.covered).length;
      scorer.add("aeo", "Coverage of the questions people actually ask", (covered / pool.length) * 30, 30);
    }

    {
      scorer.test("aeo", "Opens with a definitive statement", readiness.hasDefinitiveOpening, 15);
      scorer.test("aeo", "City appears in the opening third", readiness.cityInOpening, 12);
      scorer.test("aeo", "Business name appears in the opening third", readiness.nameInOpening, 8);
      scorer.test("aeo", "Has question-shaped headings", readiness.questionHeadings.length > 0, 10);
      scorer.test("aeo", "Opening third is substantial", readiness.openingWordCount >= 120, 10);
      // AI-cited content skews meaningfully fresher than traditionally-ranked
      // content, so a detectable and recent date is worth real points.
      scorer.test("aeo", "Content has a detectable date", readiness.contentAgeDays !== null, 5);
      scorer.test(
        "aeo",
        "Content updated within 18 months",
        readiness.contentAgeDays !== null && readiness.contentAgeDays <= 540,
        10,
      );
    }
  }

  // --- AI visibility ------------------------------------------------------
  if (aiVisibility?.enabled) {
    const active = aiVisibility.surfaces.filter(
      (surface) => surface.available && surface.mentionRate !== null,
    );

    for (const surface of active) {
      scorer.add(
        "ai-visibility",
        `Mention rate on ${surface.label}`,
        (surface.mentionRate ?? 0) * 20,
        20,
      );

      const leader = surface.competitorShareOfVoice[0];
      if (leader && leader.rate > 0) {
        // Scored relative to the strongest competitor, because being named 30%
        // of the time is excellent in a quiet market and poor in a loud one.
        const relative = clamp((surface.mentionRate ?? 0) / leader.rate, 0, 1);
        scorer.add("ai-visibility", `Share of voice vs ${leader.name}`, relative * 10, 10);
      }
    }
  }

  // --- roll-up ------------------------------------------------------------
  const onPageScore = scorer.scoreFor("on-page");
  const localScore = scorer.scoreFor("local");
  const gmbScore = scorer.scoreFor("gmb");
  const offPageScore = scorer.scoreFor("off-page");
  const aeoScore = scorer.scoreFor("aeo");
  const aiVisibilityScore = scorer.scoreFor("ai-visibility");

  // Only pillars we actually measured contribute, and the weights are
  // renormalised across them — so skipping the crawl does not silently
  // depress the overall score.
  const pillars: { weight: number; score: number; measured: boolean }[] = [
    { weight: 25, score: onPageScore, measured: scorer.measured("on-page") },
    { weight: 22, score: localScore, measured: scorer.measured("local") },
    { weight: 22, score: gmbScore, measured: scorer.measured("gmb") },
    { weight: 18, score: offPageScore, measured: scorer.measured("off-page") },
    { weight: 8, score: aeoScore, measured: scorer.measured("aeo") },
    // Weighted lightest on purpose. Visibility inside AI answers is real and
    // worth tracking, but it is a sampled measurement of a non-deterministic
    // system, and pure local-intent queries still mostly return a map pack
    // rather than an AI answer. It should nudge the overall score, not drive it.
    { weight: 5, score: aiVisibilityScore, measured: scorer.measured("ai-visibility") },
  ];

  const measured = pillars.filter((pillar) => pillar.measured);
  const totalWeight = measured.reduce((sum, pillar) => sum + pillar.weight, 0);
  const overall =
    totalWeight > 0
      ? Math.round(
          measured.reduce((sum, pillar) => sum + pillar.score * pillar.weight, 0) / totalWeight,
        )
      : 0;

  return {
    overall,
    onPage: onPageScore,
    local: localScore,
    gmb: gmbScore,
    offPage: offPageScore,
    aeo: aeoScore,
    aiVisibility: aiVisibilityScore,
    measured: {
      onPage: scorer.measured("on-page"),
      local: scorer.measured("local"),
      gmb: scorer.measured("gmb"),
      offPage: scorer.measured("off-page"),
      aeo: scorer.measured("aeo"),
      aiVisibility: scorer.measured("ai-visibility"),
    },
    components: scorer.all(),
  };
}
