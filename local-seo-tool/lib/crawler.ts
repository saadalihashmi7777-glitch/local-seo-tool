import * as cheerio from "cheerio";

import type {
  AnswerReadiness,
  BusinessInput,
  Issue,
  JsonLdSummary,
  OnPageReport,
} from "./types";

import {
  addressSimilarity,
  extractPhones,
  normalizePhone,
} from "./nap";

import {
  containsPhrase,
  fetchWithTimeout,
  isoNow,
} from "./utils";

const MAX_HTML_BYTES = 3_000_000;

/**
 * @type values we treat as a local-business node.
 */
const LOCAL_BUSINESS_TYPES = new Set(
  [
    "LocalBusiness",
    "Store",
    "Restaurant",
    "Plumber",
    "Electrician",
    "HVACBusiness",
    "RoofingContractor",
    "GeneralContractor",
    "HomeAndConstructionBusiness",
    "AutoRepair",
    "Dentist",
    "MedicalBusiness",
    "LegalService",
    "Attorney",
    "RealEstateAgent",
    "ProfessionalService",
    "HealthAndBeautyBusiness",
    "BeautySalon",
    "HairSalon",
    "Locksmith",
    "MovingCompany",
    "PestControl",
    "CleaningService",
    "ChildCare",
    "Veterinary",
    "FinancialService",
    "InsuranceAgency",
    "TravelAgency",
    "EmergencyService",
  ].map((type) => type.toLowerCase()),
);

/**
 * Required LocalBusiness schema fields.
 */
const REQUIRED_SCHEMA_FIELDS = [
  "name",
  "address",
];

/**
 * Recommended LocalBusiness schema fields.
 */
const RECOMMENDED_SCHEMA_FIELDS = [
  "telephone",
  "url",
  "image",
  "geo",
  "openingHoursSpecification",
  "priceRange",
  "areaServed",
];

/**
 * Structured data types that no longer provide useful
 * Google rich-result eligibility.
 */
const OBSOLETE_SCHEMA_TYPES = new Set([
  "faqpage",
  "howto",
]);

/**
 * Normalise a URL so that a protocol is always present.
 */
function normaliseUrl(input: string): string {
  const trimmed = input.trim();

  return /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
}

/**
 * Collect all @type values recursively from JSON-LD.
 */
function collectTypes(
  node: unknown,
  into: Set<string>,
): void {
  if (!node || typeof node !== "object") {
    return;
  }

  if (Array.isArray(node)) {
    for (const child of node) {
      collectTypes(child, into);
    }

    return;
  }

  const record = node as Record<string, unknown>;
  const type = record["@type"];

  if (typeof type === "string") {
    into.add(type);
  }

  if (Array.isArray(type)) {
    for (const value of type) {
      if (typeof value === "string") {
        into.add(value);
      }
    }
  }

  for (const value of Object.values(record)) {
    if (value && typeof value === "object") {
      collectTypes(value, into);
    }
  }
}

/**
 * Finds the first node whose @type looks like a local business.
 */
function findLocalBusinessNode(
  node: unknown,
): Record<string, unknown> | null {
  if (!node || typeof node !== "object") {
    return null;
  }

  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findLocalBusinessNode(child);

      if (found) {
        return found;
      }
    }

    return null;
  }

  const record = node as Record<string, unknown>;
  const rawType = record["@type"];

  const types = (
    Array.isArray(rawType)
      ? rawType
      : [rawType]
  ).filter(
    (type): type is string =>
      typeof type === "string",
  );

  if (
    types.some((type) =>
      LOCAL_BUSINESS_TYPES.has(
        type.toLowerCase(),
      ),
    )
  ) {
    return record;
  }

  for (const value of Object.values(record)) {
    if (value && typeof value === "object") {
      const found = findLocalBusinessNode(value);

      if (found) {
        return found;
      }
    }
  }

  return null;
}

/**
 * Analyse JSON-LD structured data.
 */
function analyseJsonLd(
  $: cheerio.CheerioAPI,
): JsonLdSummary {
  const types = new Set<string>();

  let parseErrors = 0;

  let localBusinessNode:
    | Record<string, unknown>
    | null = null;

  $(
    'script[type="application/ld+json"]',
  ).each((_, element) => {
    const raw = $(element)
      .contents()
      .text()
      .trim();

    if (!raw) {
      return;
    }

    try {
      const parsed: unknown = JSON.parse(raw);

      collectTypes(parsed, types);

      if (!localBusinessNode) {
        localBusinessNode =
          findLocalBusinessNode(parsed);
      }
    } catch {
      parseErrors++;
    }
  });

  const missingRequired: string[] = [];
  const missingRecommended: string[] = [];

  let hasSelfServingReviewMarkup = false;

  /**
   * IMPORTANT:
   * Keep the object explicitly typed as Record<string, unknown>.
   * This avoids TypeScript narrowing it to `never`.
   */
  const node: Record<string, unknown> =
    localBusinessNode ?? {};

  if (localBusinessNode !== null) {
    const has = (field: string): boolean =>
      node[field] !== undefined ||
      (
        field === "openingHoursSpecification" &&
        node["openingHours"] !== undefined
      );

    for (const field of REQUIRED_SCHEMA_FIELDS) {
      if (!has(field)) {
        missingRequired.push(field);
      }
    }

    for (const field of RECOMMENDED_SCHEMA_FIELDS) {
      if (!has(field)) {
        missingRecommended.push(field);
      }
    }

    hasSelfServingReviewMarkup =
      node["aggregateRating"] !== undefined ||
      node["review"] !== undefined;
  }

  return {
    types: [...types],
    hasLocalBusiness:
      localBusinessNode !== null,

    missingRequiredFields:
      missingRequired,

    missingRecommendedFields:
      missingRecommended,

    hasSelfServingReviewMarkup,

    obsoleteTypes: [...types].filter(
      (type) =>
        OBSOLETE_SCHEMA_TYPES.has(
          type.toLowerCase(),
        ),
    ),

    parseErrors,
  };
}

/**
 * Pull publish/modify dates from JSON-LD,
 * meta tags or <time> elements.
 */
function extractDates(
  $: cheerio.CheerioAPI,
): {
  published: string | null;
  modified: string | null;
} {
  let published: string | null = null;
  let modified: string | null = null;

  const record = (node: unknown): void => {
    if (!node || typeof node !== "object") {
      return;
    }

    if (Array.isArray(node)) {
      for (const child of node) {
        record(child);
      }

      return;
    }

    const entries =
      node as Record<string, unknown>;

    if (
      !published &&
      typeof entries.datePublished === "string"
    ) {
      published = entries.datePublished;
    }

    if (
      !modified &&
      typeof entries.dateModified === "string"
    ) {
      modified = entries.dateModified;
    }

    for (const value of Object.values(entries)) {
      if (value && typeof value === "object") {
        record(value);
      }
    }
  };

  $(
    'script[type="application/ld+json"]',
  ).each((_, element) => {
    try {
      record(
        JSON.parse(
          $(element).contents().text(),
        ),
      );
    } catch {
      // Already counted as a parse error elsewhere.
    }
  });

  published ??=
    $(
      'meta[property="article:published_time"]',
    ).attr("content") ?? null;

  modified ??=
    $(
      'meta[property="article:modified_time"]',
    ).attr("content") ?? null;

  modified ??=
    $("time[datetime]")
      .first()
      .attr("datetime") ?? null;

  const valid = (
    value: string | null,
  ): string | null => {
    if (!value) {
      return null;
    }

    const parsed = new Date(value);

    return Number.isNaN(parsed.getTime())
      ? null
      : parsed.toISOString();
  };

  return {
    published: valid(published),
    modified: valid(modified),
  };
}

/**
 * Measures whether an answer engine could lift
 * a usable answer off this page.
 */
function buildAnswerReadiness(
  $: cheerio.CheerioAPI,
  bodyWords: string[],
  headings: string[],
  business: BusinessInput,
): AnswerReadiness {
  const openingWords = bodyWords.slice(
    0,
    Math.max(
      60,
      Math.floor(bodyWords.length * 0.3),
    ),
  );

  const opening = openingWords.join(" ");

  const dates = extractDates($);

  const questionHeadings =
    headings.filter((heading) =>
      heading.trim().endsWith("?") ||
      /^(how|what|why|when|where|who|which|can|do|does|is|are|should)\b/i.test(
        heading.trim(),
      ),
    );

  const firstSentence =
    opening.split(/(?<=[.!?])\s/)[0] ?? "";

  const hasDefinitiveOpening =
    firstSentence.length > 20 &&
    firstSentence.length < 320 &&
    (
      containsPhrase(
        firstSentence,
        business.name,
      ) ||
      containsPhrase(
        firstSentence,
        business.keyword,
      ) ||
      containsPhrase(
        firstSentence,
        business.city,
      )
    );

  const mostRecent = [
    dates.modified,
    dates.published,
  ]
    .filter(
      (value): value is string =>
        Boolean(value),
    )
    .sort()
    .pop();

  return {
    questionHeadings,

    openingWordCount:
      openingWords.length,

    contentSample:
      opening.slice(0, 1200),

    hasDefinitiveOpening,

    nameInOpening:
      containsPhrase(
        opening,
        business.name,
      ),

    cityInOpening:
      containsPhrase(
        opening,
        business.city,
      ),

    publishedDate:
      dates.published,

    modifiedDate:
      dates.modified,

    contentAgeDays: mostRecent
      ? Math.round(
          (Date.now() -
            new Date(
              mostRecent,
            ).getTime()) /
            86_400_000,
        )
      : null,
  };
}

/**
 * Fetch a URL and determine whether it exists.
 */
async function exists(
  url: string,
  userAgent: string,
): Promise<boolean | null> {
  try {
    const response =
      await fetchWithTimeout(
        url,
        {
          method: "GET",

          headers: {
            "User-Agent": userAgent,
          },

          timeoutMs: 8_000,

          redirect: "follow",
        },
      );

    return response.ok;
  } catch {
    return null;
  }
}

export interface CrawlOptions {
  url: string;
  business: BusinessInput;
}

/**
 * Fetches one page and produces a deterministic
 * on-page report.
 */
export async function crawlPage({
  url,
  business,
}: CrawlOptions): Promise<OnPageReport> {
  const userAgent =
    process.env.CRAWLER_USER_AGENT ??
    "LocalSeoTool/1.0 (+personal audit bot)";

  const target = normaliseUrl(url);

  const startedAt = Date.now();

  const response =
    await fetchWithTimeout(
      target,
      {
        headers: {
          "User-Agent": userAgent,
          Accept:
            "text/html,application/xhtml+xml",
        },

        timeoutMs: 20_000,

        redirect: "follow",
      },
    );

  const responseTimeMs =
    Date.now() - startedAt;

  const html = (
    await response.text()
  ).slice(0, MAX_HTML_BYTES);

  const $ = cheerio.load(html);

  const finalUrl =
    response.url || target;

  const origin =
    new URL(finalUrl).origin;

  const host =
    new URL(finalUrl).hostname.replace(
      /^www\./,
      "",
    );

  // ----------------------------------------------------
  // HEAD
  // ----------------------------------------------------

  const title =
    $("head title")
      .first()
      .text()
      .trim() || null;

  const metaDescription =
    $(
      'meta[name="description"]',
    )
      .attr("content")
      ?.trim() ||
    $(
      'meta[property="og:description"]',
    )
      .attr("content")
      ?.trim() ||
    null;

  const canonical =
    $('link[rel="canonical"]')
      .attr("href")
      ?.trim() || null;

  const robotsMeta =
    $('meta[name="robots"]')
      .attr("content")
      ?.trim() || null;

  const lang =
    $("html")
      .attr("lang")
      ?.trim() || null;

  const hasViewport =
    $('meta[name="viewport"]')
      .length > 0;

  const openGraph = {
    title:
      $('meta[property="og:title"]')
        .attr("content")
        ?.trim(),

    description:
      $(
        'meta[property="og:description"]',
      )
        .attr("content")
        ?.trim(),

    image:
      $('meta[property="og:image"]')
        .attr("content")
        ?.trim(),
  };

  // ----------------------------------------------------
  // HEADINGS
  // ----------------------------------------------------

  const textOf = (
    selector: string,
  ): string[] =>
    $(selector)
      .map((_, element) =>
        $(element)
          .text()
          .replace(/\s+/g, " ")
          .trim(),
      )
      .get()
      .filter(Boolean);

  const h1 = textOf("h1");
  const h2 = textOf("h2");
  const h3 = textOf("h3");

  // ----------------------------------------------------
  // BODY TEXT
  // ----------------------------------------------------

  const body = $("body").clone();

  body
    .find(
      "script, style, noscript, template",
    )
    .remove();

  const bodyText = body
    .text()
    .replace(/\s+/g, " ")
    .trim();

  const words = bodyText
    .split(" ")
    .filter(Boolean);

  const wordCount = words.length;

  const first100 = words
    .slice(0, 100)
    .join(" ");

  // ----------------------------------------------------
  // IMAGES & LINKS
  // ----------------------------------------------------

  const images = $("img");

  const missingAlt = images.filter(
    (_, element) => {
      const alt =
        $(element).attr("alt");

      return (
        alt === undefined ||
        alt.trim() === ""
      );
    },
  ).length;

  let internal = 0;
  let external = 0;
  let nofollow = 0;

  $("a[href]").each(
    (_, element) => {
      const href =
        $(element).attr("href") ?? "";

      if (
        href.startsWith("#") ||
        href.startsWith("mailto:") ||
        href.startsWith("tel:")
      ) {
        return;
      }

      if (
        (
          $(element).attr("rel") ?? ""
        ).includes("nofollow")
      ) {
        nofollow++;
      }

      try {
        const resolved =
          new URL(
            href,
            finalUrl,
          );

        if (
          resolved.hostname.replace(
            /^www\./,
            "",
          ) === host
        ) {
          internal++;
        } else {
          external++;
        }
      } catch {
        // Ignore invalid URLs.
      }
    },
  );

  // ----------------------------------------------------
  // KEYWORD & LOCATION
  // ----------------------------------------------------

  const keyword =
    business.keyword;

  const city =
    business.city;

  const keywordOccurrences =
    keyword.trim()
      ? (
          bodyText
            .toLowerCase()
            .match(
              new RegExp(
                escapeRegex(
                  keyword.toLowerCase(),
                ),
                "g",
              ),
            ) ?? []
        ).length
      : 0;

  // ----------------------------------------------------
  // NAP
  // ----------------------------------------------------

  const phonesSeen =
    extractPhones(bodyText);

  const targetPhone =
    normalizePhone(
      business.phone,
    );

  const addressLine = [
    business.street,
    business.city,
    business.state,
    business.postalCode,
  ]
    .filter(Boolean)
    .join(" ");

  const similarity =
    business.street
      ? bestAddressSimilarity(
          bodyText,
          addressLine,
        )
      : null;

  // ----------------------------------------------------
  // SITE-LEVEL PROBES
  // ----------------------------------------------------

  const [
    hasRobotsTxt,
    hasSitemap,
  ] = await Promise.all([
    exists(
      `${origin}/robots.txt`,
      userAgent,
    ),

    exists(
      `${origin}/sitemap.xml`,
      userAgent,
    ),
  ]);

  // ----------------------------------------------------
  // REPORT
  // ----------------------------------------------------

  const report: OnPageReport = {
    url: target,

    finalUrl,

    statusCode:
      response.status,

    fetchedAt:
      isoNow(),

    responseTimeMs,

    htmlBytes:
      html.length,

    title,

    titleLength:
      title?.length ?? 0,

    metaDescription,

    metaDescriptionLength:
      metaDescription?.length ?? 0,

    canonical,

    robotsMeta,

    lang,

    hasViewport,

    openGraph,

    h1,

    h2,

    h3,

    wordCount,

    images: {
      total: images.length,
      missingAlt,
    },

    links: {
      internal,
      external,
      nofollow,
    },

    jsonLd:
      analyseJsonLd($),

    keywordInTitle:
      containsPhrase(
        title ?? "",
        keyword,
      ),

    keywordInH1:
      h1.some((heading) =>
        containsPhrase(
          heading,
          keyword,
        ),
      ),

    keywordInMetaDescription:
      containsPhrase(
        metaDescription ?? "",
        keyword,
      ),

    keywordInFirst100Words:
      containsPhrase(
        first100,
        keyword,
      ),

    keywordOccurrences,

    keywordDensityPct:
      wordCount > 0
        ? Number(
            (
              (keywordOccurrences /
                wordCount) *
              100
            ).toFixed(2),
          )
        : 0,

    cityInTitle:
      containsPhrase(
        title ?? "",
        city,
      ),

    cityInH1:
      h1.some((heading) =>
        containsPhrase(
          heading,
          city,
        ),
      ),

    cityOnPage:
      containsPhrase(
        bodyText,
        city,
      ),

    napOnPage: {
      phoneFound:
        phonesSeen.length > 0,

      phoneMatches:
        targetPhone
          ? phonesSeen.includes(
              targetPhone,
            )
          : null,

      phonesSeen,

      addressFound:
        similarity !== null &&
        similarity >= 0.5,

      addressSimilarity:
        similarity,

      nameFound:
        containsPhrase(
          bodyText,
          business.name,
        ),
    },

    hasSitemap,

    hasRobotsTxt,

    answerReadiness:
      buildAnswerReadiness(
        $,
        words,
        [...h1, ...h2, ...h3],
        business,
      ),

    issues: [],
  };

  report.issues =
    buildOnPageIssues(
      report,
      business,
    );

  return report;
}

/**
 * Escape a string before using it in a RegExp.
 */
function escapeRegex(
  input: string,
): string {
  return input.replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&",
  );
}

/**
 * Slides the full address over the page text
 * looking for the best-matching window.
 */
function bestAddressSimilarity(
  bodyText: string,
  addressLine: string,
): number {
  const words =
    bodyText.split(" ");

  const windowSize =
    Math.max(
      addressLine.split(" ").length + 4,
      8,
    );

  let best = 0;

  for (
    let i = 0;
    i < words.length;
    i += Math.max(
      1,
      Math.floor(windowSize / 2),
    )
  ) {
    const window = words
      .slice(
        i,
        i + windowSize,
      )
      .join(" ");

    const score =
      addressSimilarity(
        window,
        addressLine,
      );

    if (score > best) {
      best = score;
    }

    if (best > 0.95) {
      break;
    }
  }

  return Number(
    best.toFixed(2),
  );
}

/**
 * Turns raw observations into
 * severity-tagged findings.
 */
function buildOnPageIssues(
  report: OnPageReport,
  business: BusinessInput,
): Issue[] {
  const issues: Issue[] = [];

  const add = (
    issue: Issue,
  ): void => {
    issues.push(issue);
  };

  // ----------------------------------------------------
  // TITLE
  // ----------------------------------------------------

  if (!report.title) {
    add({
      severity: "critical",
      area: "on-page",
      title: "No title tag",
      detail:
        "The page has no <title>. This is an important on-page signal.",
    });
  } else {
    if (report.titleLength > 60) {
      add({
        severity: "warning",
        area: "on-page",
        title:
          "Title is likely to be truncated",
        detail:
          "Google may truncate long title links depending on available display width.",
        observed:
          `${report.titleLength} characters: "${report.title}"`,
      });
    }

    if (report.titleLength < 25) {
      add({
        severity: "warning",
        area: "on-page",
        title:
          "Title is very short",
        detail:
          "There is room to communicate the service and location more clearly.",
        observed:
          `${report.titleLength} characters: "${report.title}"`,
      });
    }

    if (!report.keywordInTitle) {
      add({
        severity: "critical",
        area: "on-page",
        title:
          "Target keyword missing from the title",
        detail:
          `"${business.keyword}" does not appear in the title tag.`,
        observed:
          `"${report.title}"`,
      });
    }

    if (!report.cityInTitle) {
      add({
        severity: "critical",
        area: "local",
        title:
          "City missing from the title",
        detail:
          `"${business.city}" does not appear in the title tag.`,
        observed:
          `"${report.title}"`,
      });
    }
  }

  // ----------------------------------------------------
  // META DESCRIPTION
  // ----------------------------------------------------

  if (!report.metaDescription) {
    add({
      severity: "warning",
      area: "on-page",
      title:
        "No meta description",
      detail:
        "Add a concise description that explains the page and gives searchers a reason to click.",
    });
  } else if (
    report.metaDescriptionLength > 160
  ) {
    add({
      severity: "info",
      area: "on-page",
      title:
        "Meta description is long",
      detail:
        "Long descriptions may be truncated in search results.",
      observed:
        `${report.metaDescriptionLength} characters`,
    });
  }

  // ----------------------------------------------------
  // HEADINGS
  // ----------------------------------------------------

  if (report.h1.length === 0) {
    add({
      severity: "critical",
      area: "on-page",
      title: "No H1",
      detail:
        "The page has no H1 heading.",
    });
  } else if (
    report.h1.length > 1
  ) {
    add({
      severity: "info",
      area: "on-page",
      title: "Multiple H1s",
      detail:
        "Multiple H1 elements are not automatically a problem, but a clear primary heading is preferable.",
      observed:
        `${report.h1.length} H1s: ${report.h1
          .slice(0, 3)
          .join(" | ")}`,
    });
  }

  if (
    report.h1.length > 0 &&
    !report.keywordInH1
  ) {
    add({
      severity: "warning",
      area: "on-page",
      title:
        "Target keyword missing from the H1",
      detail:
        `"${business.keyword}" does not appear in the H1.`,
      observed:
        report.h1[0],
    });
  }

  if (
    report.h1.length > 0 &&
    !report.cityInH1
  ) {
    add({
      severity: "warning",
      area: "local",
      title:
        "City missing from the H1",
      detail:
        `Consider mentioning "${business.city}" naturally in the primary heading.`,
      observed:
        report.h1[0],
    });
  }

  if (report.h2.length === 0) {
    add({
      severity: "info",
      area: "on-page",
      title:
        "No H2 subheadings",
      detail:
        "Subheadings help users scan the page and organize topical coverage.",
    });
  }

  // ----------------------------------------------------
  // CONTENT DEPTH
  // ----------------------------------------------------

  if (report.wordCount < 300) {
    add({
      severity: "critical",
      area: "on-page",
      title:
        "Very thin content",
      detail:
        "The page contains very little visible text. Add genuinely useful information about services, locations, process, pricing factors and customer questions.",
      observed:
        `${report.wordCount} words`,
    });
  } else if (
    report.wordCount < 600
  ) {
    add({
      severity: "warning",
      area: "on-page",
      title:
        "Content is on the thin side",
      detail:
        "Consider expanding with useful service information, service areas, process details and customer questions.",
      observed:
        `${report.wordCount} words`,
    });
  }

  if (
    !report.keywordInFirst100Words
  ) {
    add({
      severity: "warning",
      area: "on-page",
      title:
        "Keyword missing from the opening",
      detail:
        `"${business.keyword}" does not appear in the first 100 words.`,
    });
  }

  if (
    report.keywordDensityPct > 4
  ) {
    add({
      severity: "warning",
      area: "on-page",
      title:
        "Keyword density looks unusually high",
      detail:
        "Very frequent exact-match repetition can make copy sound unnatural. Prioritize natural language and topic coverage instead.",
      observed:
        `${report.keywordDensityPct}% (${report.keywordOccurrences} occurrences)`,
    });
  }

  if (!report.cityOnPage) {
    add({
      severity: "critical",
      area: "local",
      title:
        "City never mentioned on the page",
      detail:
        `"${business.city}" does not appear anywhere in the visible copy.`,
    });
  }

  // ----------------------------------------------------
  // NAP
  // ----------------------------------------------------

  if (
    !report.napOnPage.phoneFound
  ) {
    add({
      severity: "critical",
      area: "local",
      title:
        "No phone number in the page text",
      detail:
        "No phone number was detected in visible page text.",
    });
  } else if (
    report.napOnPage.phoneMatches === false
  ) {
    add({
      severity: "critical",
      area: "local",
      title:
        "Phone number on the page does not match your NAP",
      detail:
        "The phone number detected on the page does not match the supplied business phone.",
      observed:
        `Found: ${report.napOnPage.phonesSeen.join(", ")}`,
    });
  }

  if (
    !report.napOnPage.addressFound &&
    report.napOnPage.addressSimilarity !== null
  ) {
    add({
      severity: "warning",
      area: "local",
      title:
        "Address not clearly present on the page",
      detail:
        "Consider displaying the business address as crawlable text where appropriate.",
      observed:
        `Best match score ${report.napOnPage.addressSimilarity}`,
    });
  }

  // ----------------------------------------------------
  // SCHEMA
  // ----------------------------------------------------

  if (
    !report.jsonLd.hasLocalBusiness
  ) {
    add({
      severity: "critical",
      area: "technical",
      title:
        "No LocalBusiness structured data",
      detail:
        "No LocalBusiness schema node was detected in the page's JSON-LD.",
      observed:
        report.jsonLd.types.length
          ? `Schema types present: ${report.jsonLd.types.join(", ")}`
          : "No JSON-LD found at all",
    });
  } else {
    if (
      report.jsonLd
        .missingRequiredFields
        .length > 0
    ) {
      add({
        severity: "critical",
        area: "technical",
        title:
          "LocalBusiness schema is missing a required property",
        detail:
          "The detected LocalBusiness node is missing required information.",
        observed:
          report.jsonLd
            .missingRequiredFields
            .join(", "),
      });
    }

    if (
      report.jsonLd
        .missingRecommendedFields
        .length > 0
    ) {
      add({
        severity: "info",
        area: "technical",
        title:
          "LocalBusiness schema could carry more detail",
        detail:
          "These properties can make the structured data more complete, but they are recommendations rather than automatic ranking requirements.",
        observed:
          report.jsonLd
            .missingRecommendedFields
            .join(", "),
      });
    }
  }

  if (
    report.jsonLd
      .hasSelfServingReviewMarkup
  ) {
    add({
      severity: "warning",
      area: "technical",
      title:
        "Review markup detected on the LocalBusiness node",
      detail:
        "Review and aggregateRating markup should be checked carefully against Google's current structured-data eligibility and guidelines before being used.",
      observed:
        "aggregateRating or review found on the LocalBusiness node",
    });
  }

  if (
    report.jsonLd.obsoleteTypes
      .length > 0
  ) {
    add({
      severity: "info",
      area: "technical",
      title:
        "Structured data type may no longer provide Google rich-result eligibility",
      detail:
        "The page contains FAQPage or HowTo structured data. Keep it only when it serves a legitimate structured-data purpose; do not promise a Google rich result from it.",
      observed:
        report.jsonLd.obsoleteTypes.join(
          ", ",
        ),
    });
  }

  if (
    report.jsonLd.parseErrors > 0
  ) {
    add({
      severity: "critical",
      area: "technical",
      title:
        "Invalid JSON-LD on the page",
      detail:
        "At least one JSON-LD block could not be parsed as JSON.",
      observed:
        `${report.jsonLd.parseErrors} block(s) failed to parse`,
    });
  }

  // ----------------------------------------------------
  // TECHNICAL
  // ----------------------------------------------------

  if (!report.canonical) {
    add({
      severity: "info",
      area: "technical",
      title:
        "No canonical tag",
      detail:
        "Consider adding a canonical URL when duplicate or alternate URLs could exist.",
    });
  }

  if (
    report.robotsMeta &&
    /noindex/i.test(
      report.robotsMeta,
    )
  ) {
    add({
      severity: "critical",
      area: "technical",
      title:
        "Page is set to noindex",
      detail:
        "This page is instructed not to be indexed by search engines.",
      observed:
        report.robotsMeta,
    });
  }

  if (!report.hasViewport) {
    add({
      severity: "critical",
      area: "technical",
      title:
        "No viewport meta tag",
      detail:
        "The page does not declare a viewport meta tag for responsive mobile rendering.",
    });
  }

  if (
    report.images.missingAlt > 0
  ) {
    add({
      severity:
        report.images.missingAlt > 5
          ? "warning"
          : "info",
      area: "on-page",
      title:
        "Images without alt text",
      detail:
        "Some images do not have alt attributes. Add useful descriptive alt text where appropriate.",
      observed:
        `${report.images.missingAlt} of ${report.images.total} images`,
    });
  }

  if (
    report.links.internal < 5
  ) {
    add({
      severity: "warning",
      area: "on-page",
      title:
        "Very few internal links",
      detail:
        "Consider linking naturally to relevant services, locations and other useful pages.",
      observed:
        `${report.links.internal} internal links`,
    });
  }

  if (
    report.hasSitemap === false
  ) {
    add({
      severity: "warning",
      area: "technical",
      title:
        "No sitemap.xml found",
      detail:
        "The site's /sitemap.xml endpoint returned a non-OK response.",
    });
  }

  if (
    report.hasRobotsTxt === false
  ) {
    add({
      severity: "info",
      area: "technical",
      title:
        "No robots.txt found",
      detail:
        "A robots.txt file is not mandatory for every site, but it can provide crawler directives and identify the sitemap.",
    });
  }

  // ----------------------------------------------------
  // ANSWER ENGINE READINESS
  // ----------------------------------------------------

  const readiness =
    report.answerReadiness;

  if (
    !readiness.hasDefinitiveOpening
  ) {
    add({
      severity: "warning",
      area: "aeo",
      title:
        "The page does not open with a definitive statement",
      detail:
        "Make the opening sentence immediately explain who the business is, what it does and where it serves.",
      observed:
        readiness.contentSample.slice(
          0,
          160,
        ) ||
        "(no body copy found)",
    });
  }

  if (
    !readiness.cityInOpening
  ) {
    add({
      severity: "warning",
      area: "aeo",
      title:
        "City missing from the opening section",
      detail:
        `"${business.city}" does not appear in the opening portion of the visible content.`,
    });
  }

  if (
    !readiness.nameInOpening
  ) {
    add({
      severity: "info",
      area: "aeo",
      title:
        "Business name missing from the opening section",
      detail:
        "Mentioning the business naturally near the beginning can make the page's identity clearer.",
    });
  }

  if (
    readiness.questionHeadings
      .length === 0
  ) {
    add({
      severity: "info",
      area: "aeo",
      title:
        "No question-shaped headings",
      detail:
        "Customer-question headings can make useful answer sections easier to identify and scan.",
    });
  }

  if (
    readiness.contentAgeDays === null
  ) {
    add({
      severity: "info",
      area: "aeo",
      title:
        "No publish or modified date detectable",
      detail:
        "No valid publication or modification date was detected.",
    });
  } else if (
    readiness.contentAgeDays > 540
  ) {
    add({
      severity: "warning",
      area: "aeo",
      title:
        "Content looks stale",
      detail:
        "Consider reviewing the content and updating it when there are genuine changes or new information.",
      observed:
        `Last dated ${readiness.contentAgeDays} days ago`,
    });
  }

  // ----------------------------------------------------
  // RESPONSE TIME
  // ----------------------------------------------------

  if (
    report.responseTimeMs > 2500
  ) {
    add({
      severity: "warning",
      area: "technical",
      title:
        "Slow server response",
      detail:
        "The server response was slow from the crawler's perspective. Treat this as an indicative measurement because network conditions vary.",
      observed:
        `${report.responseTimeMs} ms to receive the HTML response`,
    });
  }

  return issues;
}