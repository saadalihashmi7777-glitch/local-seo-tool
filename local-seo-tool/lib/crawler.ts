import * as cheerio from "cheerio";
import type {
  AnswerReadiness,
  BusinessInput,
  Issue,
  JsonLdSummary,
  OnPageReport,
} from "./types";
import { addressSimilarity, extractPhones, normalizePhone } from "./nap";
import { containsPhrase, fetchWithTimeout, isoNow } from "./utils";

const MAX_HTML_BYTES = 3_000_000;

/** @type values we treat as a local-business node. */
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
  ].map((t) => t.toLowerCase()),
);

/**
 * Google requires exactly two properties on a LocalBusiness node. Everything
 * else is a recommendation, and conflating the two produces the sort of
 * alarming "9 missing fields!" output that sends people off to add markup that
 * changes nothing.
 * https://developers.google.com/search/docs/appearance/structured-data/local-business
 */
const REQUIRED_SCHEMA_FIELDS = ["name", "address"];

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
 * Structured data types Google has withdrawn support for. FAQ rich results
 * stopped appearing on 7 May 2026 and the documentation was deleted on
 * 15 June 2026; HowTo was deprecated in August 2023. Markup for either is
 * harmless but inert, and any tool still recommending it is wasting the
 * reader's afternoon.
 */
const OBSOLETE_SCHEMA_TYPES = new Set(["faqpage", "howto"]);

function normaliseUrl(input: string): string {
  const trimmed = input.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}
  const trimmed = input.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function collectTypes(node: unknown, into: Set<string>): void {
  if (!node || typeof node !== "object") return;

  if (Array.isArray(node)) {
    for (const child of node) collectTypes(child, into);
    return;
  }

  const record = node as Record<string, unknown>;
  const type = record["@type"];
  if (typeof type === "string") into.add(type);
  if (Array.isArray(type)) for (const t of type) if (typeof t === "string") into.add(t);

  for (const value of Object.values(record)) {
    if (value && typeof value === "object") collectTypes(value, into);
  }
}

/** Finds the first node whose @type looks like a local business. */
function findLocalBusinessNode(node: unknown): Record<string, unknown> | null {
  if (!node || typeof node !== "object") return null;

  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findLocalBusinessNode(child);
      if (found) return found;
    }
    return null;
  }

  const record = node as Record<string, unknown>;
  const rawType = record["@type"];
  const types = (Array.isArray(rawType) ? rawType : [rawType]).filter(
    (t): t is string => typeof t === "string",
  );

  if (types.some((t) => LOCAL_BUSINESS_TYPES.has(t.toLowerCase()))) {
    return record;
  }

  for (const value of Object.values(record)) {
    if (value && typeof value === "object") {
      const found = findLocalBusinessNode(value);
      if (found) return found;
    }
  }
  return null;
}

function analyseJsonLd($: cheerio.CheerioAPI): JsonLdSummary {
  const types = new Set<string>();
  let parseErrors = 0;
  let localBusinessNode: Record<string, unknown> | null = null;

  $('script[type="application/ld+json"]').each((_, element) => {
    const raw = $(element).contents().text().trim();
    if (!raw) return;
    try {
      const parsed: unknown = JSON.parse(raw);
      collectTypes(parsed, types);
      if (!localBusinessNode) localBusinessNode = findLocalBusinessNode(parsed);
    } catch {
      parseErrors++;
    }
  });

  const missingRequired: string[] = [];
  const missingRecommended: string[] = [];
  let hasSelfServingReviewMarkup = false;

  if (localBusinessNode) {
    const node = localBusinessNode as Record<string, unknown>;

    const has = (field: string): boolean =>
      node[field] !== undefined ||
      (field === "openingHoursSpecification" && node.openingHours !== undefined);

    for (const field of REQUIRED_SCHEMA_FIELDS) if (!has(field)) missingRequired.push(field);
    for (const field of RECOMMENDED_SCHEMA_FIELDS) if (!has(field)) missingRecommended.push(field);

    hasSelfServingReviewMarkup =
      node.aggregateRating !== undefined || node.review !== undefined;
  }

  return {
    types: [...types],
    hasLocalBusiness: Boolean(localBusinessNode),
    missingRequiredFields: missingRequired,
    missingRecommendedFields: missingRecommended,
    hasSelfServingReviewMarkup,
    obsoleteTypes: [...types].filter((type) => OBSOLETE_SCHEMA_TYPES.has(type.toLowerCase())),
    parseErrors,
  };
}

/** Pulls publish/modify dates from JSON-LD, meta tags or <time> elements. */
function extractDates($: cheerio.CheerioAPI): {
  published: string | null;
  modified: string | null;
} {
  let published: string | null = null;
  let modified: string | null = null;

  const record = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const child of node) record(child);
      return;
    }
    const entries = node as Record<string, unknown>;
    if (!published && typeof entries.datePublished === "string") published = entries.datePublished;
    if (!modified && typeof entries.dateModified === "string") modified = entries.dateModified;
    for (const value of Object.values(entries)) {
      if (value && typeof value === "object") record(value);
    }
  };

  $('script[type="application/ld+json"]').each((_, element) => {
    try {
      record(JSON.parse($(element).contents().text()));
    } catch {
      /* already counted as a parse error elsewhere */
    }
  });

  published ??= $('meta[property="article:published_time"]').attr("content") ?? null;
  modified ??= $('meta[property="article:modified_time"]').attr("content") ?? null;
  modified ??= $("time[datetime]").first().attr("datetime") ?? null;

  const valid = (value: string | null): string | null => {
    if (!value) return null;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  };

  return { published: valid(published), modified: valid(modified) };
}

/**
 * Measures whether an answer engine could lift a usable answer off this page.
 *
 * The opening third gets special weight because that is where citations
 * actually concentrate — Kevin Indig's analysis of 1.2M ChatGPT responses put
 * 44.2% of cited passages in the first 30% of a page.
 */
function buildAnswerReadiness(
  $: cheerio.CheerioAPI,
  bodyWords: string[],
  headings: string[],
  business: BusinessInput,
): AnswerReadiness {
  const openingWords = bodyWords.slice(0, Math.max(60, Math.floor(bodyWords.length * 0.3)));
  const opening = openingWords.join(" ");
  const dates = extractDates($);

  const questionHeadings = headings.filter(
    (heading) =>
      heading.trim().endsWith("?") ||
      /^(how|what|why|when|where|who|which|can|do|does|is|are|should)\b/i.test(heading.trim()),
  );

  // A definitive opening states plainly what the business is and where. The
  // failure mode this catches is the page that opens with "In today's
  // fast-paced world…" and never says what it sells.
  const firstSentence = opening.split(/(?<=[.!?])\s/)[0] ?? "";
  const hasDefinitiveOpening =
    firstSentence.length > 20 &&
    firstSentence.length < 320 &&
    (containsPhrase(firstSentence, business.name) ||
      containsPhrase(firstSentence, business.keyword) ||
      containsPhrase(firstSentence, business.city));

  const mostRecent = [dates.modified, dates.published]
    .filter((value): value is string => Boolean(value))
    .sort()
    .pop();

  return {
    questionHeadings,
    openingWordCount: openingWords.length,
    contentSample: opening.slice(0, 1200),
    hasDefinitiveOpening,
    nameInOpening: containsPhrase(opening, business.name),
    cityInOpening: containsPhrase(opening, business.city),
    publishedDate: dates.published,
    modifiedDate: dates.modified,
    contentAgeDays: mostRecent
      ? Math.round((Date.now() - new Date(mostRecent).getTime()) / 86_400_000)
      : null,
  };
}

/** HEAD-then-GET probe that tolerates hosts which reject HEAD. */
async function exists(url: string, userAgent: string): Promise<boolean | null> {
  try {
    const response = await fetchWithTimeout(url, {
      method: "GET",
      headers: { "User-Agent": userAgent },
      timeoutMs: 8_000,
      redirect: "follow",
    });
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
 * Fetches one page and produces a fully deterministic on-page report.
 *
 * Nothing here is inferred by a model — every field is something literally
 * observed in the HTML, which is what makes the downstream advice specific
 * instead of generic.
 */
export async function crawlPage({ url, business }: CrawlOptions): Promise<OnPageReport> {
  const userAgent =
    process.env.CRAWLER_USER_AGENT ?? "LocalSeoTool/1.0 (+personal audit bot)";
  const target = normaliseUrl(url);
  const startedAt = Date.now();

  const response = await fetchWithTimeout(target, {
    headers: { "User-Agent": userAgent, Accept: "text/html,application/xhtml+xml" },
    timeoutMs: 20_000,
    redirect: "follow",
  });

  const responseTimeMs = Date.now() - startedAt;
  const html = (await response.text()).slice(0, MAX_HTML_BYTES);
  const $ = cheerio.load(html);
  const finalUrl = response.url || target;
  const origin = new URL(finalUrl).origin;
  const host = new URL(finalUrl).hostname.replace(/^www\./, "");

  // --- head ---------------------------------------------------------------
  const title = $("head title").first().text().trim() || null;
  const metaDescription =
    $('meta[name="description"]').attr("content")?.trim() ||
    $('meta[property="og:description"]').attr("content")?.trim() ||
    null;
  const canonical = $('link[rel="canonical"]').attr("href")?.trim() || null;
  const robotsMeta = $('meta[name="robots"]').attr("content")?.trim() || null;
  const lang = $("html").attr("lang")?.trim() || null;
  const hasViewport = $('meta[name="viewport"]').length > 0;

  const openGraph = {
    title: $('meta[property="og:title"]').attr("content")?.trim(),
    description: $('meta[property="og:description"]').attr("content")?.trim(),
    image: $('meta[property="og:image"]').attr("content")?.trim(),
  };

  // --- headings -----------------------------------------------------------
  const textOf = (selector: string) =>
    $(selector)
      .map((_, element) => $(element).text().replace(/\s+/g, " ").trim())
      .get()
      .filter(Boolean);

  const h1 = textOf("h1");
  const h2 = textOf("h2");
  const h3 = textOf("h3");

  // --- body text ----------------------------------------------------------
  const body = $("body").clone();
  body.find("script, style, noscript, template").remove();
  const bodyText = body.text().replace(/\s+/g, " ").trim();
  const words = bodyText.split(" ").filter(Boolean);
  const wordCount = words.length;
  const first100 = words.slice(0, 100).join(" ");

  // --- images and links ---------------------------------------------------
  const images = $("img");
  const missingAlt = images.filter((_, element) => {
    const alt = $(element).attr("alt");
    return alt === undefined || alt.trim() === "";
  }).length;

  let internal = 0;
  let external = 0;
  let nofollow = 0;
  $("a[href]").each((_, element) => {
    const href = $(element).attr("href") ?? "";
    if (href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) return;
    if (($(element).attr("rel") ?? "").includes("nofollow")) nofollow++;
    try {
      const resolved = new URL(href, finalUrl);
      if (resolved.hostname.replace(/^www\./, "") === host) internal++;
      else external++;
    } catch {
      /* unparseable href — ignore rather than crash the crawl */
    }
  });

  // --- keyword and location placement -------------------------------------
  const keyword = business.keyword;
  const city = business.city;
  const keywordOccurrences = keyword.trim()
    ? (bodyText.toLowerCase().match(new RegExp(escapeRegex(keyword.toLowerCase()), "g")) ?? [])
        .length
    : 0;

  // --- NAP on the page ----------------------------------------------------
  const phonesSeen = extractPhones(bodyText);
  const targetPhone = normalizePhone(business.phone);
  const addressLine = [business.street, business.city, business.state, business.postalCode]
    .filter(Boolean)
    .join(" ");
  const similarity = business.street ? bestAddressSimilarity(bodyText, addressLine) : null;

  // --- site-level probes --------------------------------------------------
  const [hasRobotsTxt, hasSitemap] = await Promise.all([
    exists(`${origin}/robots.txt`, userAgent),
    exists(`${origin}/sitemap.xml`, userAgent),
  ]);

  const report: OnPageReport = {
    url: target,
    finalUrl,
    statusCode: response.status,
    fetchedAt: isoNow(),
    responseTimeMs,
    htmlBytes: html.length,

    title,
    titleLength: title?.length ?? 0,
    metaDescription,
    metaDescriptionLength: metaDescription?.length ?? 0,
    canonical,
    robotsMeta,
    lang,
    hasViewport,
    openGraph,

    h1,
    h2,
    h3,

    wordCount,
    images: { total: images.length, missingAlt },
    links: { internal, external, nofollow },

    jsonLd: analyseJsonLd($),

    keywordInTitle: containsPhrase(title ?? "", keyword),
    keywordInH1: h1.some((heading) => containsPhrase(heading, keyword)),
    keywordInMetaDescription: containsPhrase(metaDescription ?? "", keyword),
    keywordInFirst100Words: containsPhrase(first100, keyword),
    keywordOccurrences,
    keywordDensityPct: wordCount > 0 ? Number(((keywordOccurrences / wordCount) * 100).toFixed(2)) : 0,
    cityInTitle: containsPhrase(title ?? "", city),
    cityInH1: h1.some((heading) => containsPhrase(heading, city)),
    cityOnPage: containsPhrase(bodyText, city),

    napOnPage: {
      phoneFound: phonesSeen.length > 0,
      phoneMatches: targetPhone ? phonesSeen.includes(targetPhone) : null,
      phonesSeen,
      addressFound: similarity !== null && similarity >= 0.5,
      addressSimilarity: similarity,
      nameFound: containsPhrase(bodyText, business.name),
    },

    hasSitemap,
    hasRobotsTxt,

    answerReadiness: buildAnswerReadiness($, words, [...h1, ...h2, ...h3], business),

    issues: [],
  };

  report.issues = buildOnPageIssues(report, business);
  return report;
}

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Slides the full address over the page text looking for the best-matching
 * window, so an address split across lines still registers.
 */
function bestAddressSimilarity(bodyText: string, addressLine: string): number {
  const words = bodyText.split(" ");
  const windowSize = Math.max(addressLine.split(" ").length + 4, 8);
  let best = 0;

  for (let i = 0; i < words.length; i += Math.max(1, Math.floor(windowSize / 2))) {
    const window = words.slice(i, i + windowSize).join(" ");
    const score = addressSimilarity(window, addressLine);
    if (score > best) best = score;
    if (best > 0.95) break;
  }
  return Number(best.toFixed(2));
}

/** Turns raw observations into severity-tagged findings. */
function buildOnPageIssues(report: OnPageReport, business: BusinessInput): Issue[] {
  const issues: Issue[] = [];
  const add = (issue: Issue) => issues.push(issue);

  // Title
  if (!report.title) {
    add({
      severity: "critical",
      area: "on-page",
      title: "No title tag",
      detail: "The page has no <title>. This is the single strongest on-page signal.",
    });
  } else {
    if (report.titleLength > 60) {
      add({
        severity: "warning",
        area: "on-page",
        title: "Title is likely to be truncated",
        detail: "Google typically cuts titles around 60 characters.",
        observed: `${report.titleLength} characters: "${report.title}"`,
      });
    }
    if (report.titleLength < 25) {
      add({
        severity: "warning",
        area: "on-page",
        title: "Title is very short",
        detail: "There is room to add the service and the city.",
        observed: `${report.titleLength} characters: "${report.title}"`,
      });
    }
    if (!report.keywordInTitle) {
      add({
        severity: "critical",
        area: "on-page",
        title: "Target keyword missing from the title",
        detail: `"${business.keyword}" does not appear in the title tag.`,
        observed: `"${report.title}"`,
      });
    }
    if (!report.cityInTitle) {
      add({
        severity: "critical",
        area: "local",
        title: "City missing from the title",
        detail: `"${business.city}" does not appear in the title tag — the clearest local relevance signal you control.`,
        observed: `"${report.title}"`,
      });
    }
  }

  // Meta description
  if (!report.metaDescription) {
    add({
      severity: "warning",
      area: "on-page",
      title: "No meta description",
      detail: "Google will assemble one for you, usually less persuasively than you would.",
    });
  } else if (report.metaDescriptionLength > 160) {
    add({
      severity: "info",
      area: "on-page",
      title: "Meta description is long",
      detail: "Descriptions over roughly 160 characters get truncated.",
      observed: `${report.metaDescriptionLength} characters`,
    });
  }

  // Headings
  if (report.h1.length === 0) {
    add({
      severity: "critical",
      area: "on-page",
      title: "No H1",
      detail: "The page has no H1 heading.",
    });
  } else if (report.h1.length > 1) {
    add({
      severity: "info",
      area: "on-page",
      title: "Multiple H1s",
      detail: "Not penalised, but it muddies what the page is about.",
      observed: `${report.h1.length} H1s: ${report.h1.slice(0, 3).join(" | ")}`,
    });
  }
  if (report.h1.length > 0 && !report.keywordInH1) {
    add({
      severity: "warning",
      area: "on-page",
      title: "Target keyword missing from the H1",
      detail: `"${business.keyword}" does not appear in the H1.`,
      observed: report.h1[0],
    });
  }
  if (report.h1.length > 0 && !report.cityInH1) {
    add({
      severity: "warning",
      area: "local",
      title: "City missing from the H1",
      detail: `Adding "${business.city}" to the H1 reinforces local relevance.`,
      observed: report.h1[0],
    });
  }
  if (report.h2.length === 0) {
    add({
      severity: "info",
      area: "on-page",
      title: "No H2 subheadings",
      detail: "Subheadings help both scanning and topical coverage.",
    });
  }

  // Content depth
  if (report.wordCount < 300) {
    add({
      severity: "critical",
      area: "on-page",
      title: "Very thin content",
      detail: "Service pages competing in a map pack generally need substantially more depth.",
      observed: `${report.wordCount} words`,
    });
  } else if (report.wordCount < 600) {
    add({
      severity: "warning",
      area: "on-page",
      title: "Content is on the thin side",
      detail: "Consider expanding with services, service area, process and FAQs.",
      observed: `${report.wordCount} words`,
    });
  }
  if (!report.keywordInFirst100Words) {
    add({
      severity: "warning",
      area: "on-page",
      title: "Keyword missing from the opening",
      detail: `"${business.keyword}" does not appear in the first 100 words.`,
    });
  }
  if (report.keywordDensityPct > 4) {
    add({
      severity: "warning",
      area: "on-page",
      title: "Keyword density looks like stuffing",
      detail: "Above roughly 4% reads as spam to both people and search engines.",
      observed: `${report.keywordDensityPct}% (${report.keywordOccurrences} occurrences)`,
    });
  }
  if (!report.cityOnPage) {
    add({
      severity: "critical",
      area: "local",
      title: "City never mentioned on the page",
      detail: `"${business.city}" does not appear anywhere in the visible copy.`,
    });
  }

  // NAP
  if (!report.napOnPage.phoneFound) {
    add({
      severity: "critical",
      area: "local",
      title: "No phone number in the page text",
      detail:
        "A phone number rendered as text (not only inside an image or a script) is a basic local signal.",
    });
  } else if (report.napOnPage.phoneMatches === false) {
    add({
      severity: "critical",
      area: "local",
      title: "Phone number on the page does not match your NAP",
      detail: "Inconsistent phone numbers across your own site and listings dilute trust.",
      observed: `Found: ${report.napOnPage.phonesSeen.join(", ")}`,
    });
  }
  if (!report.napOnPage.addressFound && report.napOnPage.addressSimilarity !== null) {
    add({
      severity: "warning",
      area: "local",
      title: "Address not clearly present on the page",
      detail: "Put the full street address in the footer, as crawlable text.",
      observed: `Best match score ${report.napOnPage.addressSimilarity}`,
    });
  }

  // Schema
  if (!report.jsonLd.hasLocalBusiness) {
    add({
      severity: "critical",
      area: "technical",
      title: "No LocalBusiness structured data",
      detail: "Add the JSON-LD block generated on the Schema tab to your page head.",
      observed: report.jsonLd.types.length
        ? `Schema types present: ${report.jsonLd.types.join(", ")}`
        : "No JSON-LD found at all",
    });
  } else {
    if (report.jsonLd.missingRequiredFields.length > 0) {
      add({
        severity: "critical",
        area: "technical",
        title: "LocalBusiness schema is missing a required property",
        detail:
          "Google requires name and address on a LocalBusiness node. Without them the markup may be ignored.",
        observed: report.jsonLd.missingRequiredFields.join(", "),
      });
    }
    if (report.jsonLd.missingRecommendedFields.length > 0) {
      add({
        severity: "info",
        area: "technical",
        title: "LocalBusiness schema could carry more detail",
        detail:
          "These are recommended, not required — worth adding, but not urgent, and none of them affect AI features.",
        observed: report.jsonLd.missingRecommendedFields.join(", "),
      });
    }
  }

  if (report.jsonLd.hasSelfServingReviewMarkup) {
    add({
      severity: "warning",
      area: "technical",
      title: "Self-serving review markup on your own LocalBusiness node",
      detail:
        "Google documents aggregateRating and review as being for sites that capture reviews about OTHER businesses. Marking up your own reviews on your own page is against that guidance — remove it.",
      observed: "aggregateRating or review found on the LocalBusiness node",
    });
  }

  if (report.jsonLd.obsoleteTypes.length > 0) {
    add({
      severity: "info",
      area: "technical",
      title: "Structured data Google no longer supports",
      detail:
        "FAQ rich results stopped appearing on 7 May 2026 and HowTo was deprecated in 2023. This markup is harmless but does nothing — including for AI features, which Google says need no special markup at all.",
      observed: report.jsonLd.obsoleteTypes.join(", "),
    });
  }
  if (report.jsonLd.parseErrors > 0) {
    add({
      severity: "critical",
      area: "technical",
      title: "Invalid JSON-LD on the page",
      detail: "At least one structured-data block does not parse, so it is ignored entirely.",
      observed: `${report.jsonLd.parseErrors} block(s) failed to parse`,
    });
  }

  // Technical
  if (!report.canonical) {
    add({
      severity: "info",
      area: "technical",
      title: "No canonical tag",
      detail: "A self-referencing canonical avoids duplicate-URL ambiguity.",
    });
  }
  if (report.robotsMeta && /noindex/i.test(report.robotsMeta)) {
    add({
      severity: "critical",
      area: "technical",
      title: "Page is set to noindex",
      detail: "This page cannot rank at all while this tag is present.",
      observed: report.robotsMeta,
    });
  }
  if (!report.hasViewport) {
    add({
      severity: "critical",
      area: "technical",
      title: "No viewport meta tag",
      detail: "Local searches are overwhelmingly mobile. Without this the page is not mobile-ready.",
    });
  }
  if (report.images.missingAlt > 0) {
    add({
      severity: report.images.missingAlt > 5 ? "warning" : "info",
      area: "on-page",
      title: "Images without alt text",
      detail: "Alt text is a free place to describe the service and the city.",
      observed: `${report.images.missingAlt} of ${report.images.total} images`,
    });
  }
  if (report.links.internal < 5) {
    add({
      severity: "warning",
      area: "on-page",
      title: "Very few internal links",
      detail: "Link to related services and other city pages to spread relevance.",
      observed: `${report.links.internal} internal links`,
    });
  }
  if (report.hasSitemap === false) {
    add({
      severity: "warning",
      area: "technical",
      title: "No sitemap.xml found",
      detail: "Checked /sitemap.xml at the site root and got a non-OK response.",
    });
  }
  if (report.hasRobotsTxt === false) {
    add({
      severity: "info",
      area: "technical",
      title: "No robots.txt found",
      detail: "Not fatal, but it is where your sitemap should be declared.",
    });
  }
  // --- answer-engine readiness -------------------------------------------
  const readiness = report.answerReadiness;

  if (!readiness.hasDefinitiveOpening) {
    add({
      severity: "warning",
      area: "aeo",
      title: "The page does not open with a definitive statement",
      detail:
        "Answer engines lift disproportionately from the opening of a page. The first sentence should say plainly who you are, what you do and where — not warm up to it.",
      observed: readiness.contentSample.slice(0, 160) || "(no body copy found)",
    });
  }

  if (!readiness.cityInOpening) {
    add({
      severity: "warning",
      area: "aeo",
      title: "City missing from the opening third of the page",
      detail: `Citations concentrate in the first 30% of a page, and "${business.city}" does not appear there.`,
    });
  }

  if (!readiness.nameInOpening) {
    add({
      severity: "info",
      area: "aeo",
      title: "Business name missing from the opening third",
      detail:
        "An answer engine that lifts your opening should come away knowing which business it is describing.",
    });
  }

  if (readiness.questionHeadings.length === 0) {
    add({
      severity: "info",
      area: "aeo",
      title: "No question-shaped headings",
      detail:
        "Headings phrased as real customer questions give an answer engine a clean question-answer pair to lift. Note this is about the copy, not about FAQ markup — Google removed FAQ rich results in May 2026.",
    });
  }

  if (readiness.contentAgeDays === null) {
    add({
      severity: "info",
      area: "aeo",
      title: "No publish or modified date detectable",
      detail:
        "AI-cited content skews fresher than traditionally-ranked content, and there is no date on this page for anything to judge.",
    });
  } else if (readiness.contentAgeDays > 540) {
    add({
      severity: "warning",
      area: "aeo",
      title: "Content looks stale",
      detail: "A visible, honest refresh date helps on surfaces that favour recency.",
      observed: `Last dated ${readiness.contentAgeDays} days ago`,
    });
  }

  if (report.responseTimeMs > 2500) {
    add({
      severity: "warning",
      area: "technical",
      title: "Slow server response",
      detail: "Measured from this machine, so treat it as indicative rather than exact.",
      observed: `${report.responseTimeMs} ms to first byte of HTML`,
    });
  }

  return issues;
}
