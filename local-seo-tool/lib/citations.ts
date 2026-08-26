import type { BusinessInput, CitationCheck, CitationReport, Issue, WebResult } from "./types";
import { extractPhones, formatPhone, nameSimilarity, normalizePhone } from "./nap";
import type { SerpProvider } from "./serp";
import { isoNow, unique } from "./utils";

/**
 * Citation / NAP consistency sweep.
 *
 * The cheap way to do this would be one SERP query per directory — 18 queries,
 * 18 credits, per audit. Instead this runs two broad queries and matches the
 * returned domains against the directory list, so adding directories costs
 * nothing.
 *
 * The trade-off is honest and worth stating in the UI: this sees search
 * snippets, not the listings themselves. It reliably answers "does a listing
 * exist and is Google showing a phone number that disagrees with yours", and
 * it cannot audit a field the snippet does not show.
 */

export interface Directory {
  domain: string;
  label: string;
  /** Roughly how much this citation matters for local ranking and trust. */
  weight: number;
}

export const DIRECTORIES: Directory[] = [
  { domain: "yelp.com", label: "Yelp", weight: 10 },
  { domain: "facebook.com", label: "Facebook", weight: 9 },
  { domain: "bbb.org", label: "Better Business Bureau", weight: 8 },
  { domain: "yellowpages.com", label: "Yellow Pages", weight: 7 },
  { domain: "apple.com", label: "Apple Maps / Business Connect", weight: 8 },
  { domain: "bing.com", label: "Bing Places", weight: 7 },
  { domain: "mapquest.com", label: "MapQuest", weight: 5 },
  { domain: "foursquare.com", label: "Foursquare", weight: 5 },
  { domain: "angi.com", label: "Angi", weight: 7 },
  { domain: "thumbtack.com", label: "Thumbtack", weight: 6 },
  { domain: "houzz.com", label: "Houzz", weight: 5 },
  { domain: "nextdoor.com", label: "Nextdoor", weight: 6 },
  { domain: "alignable.com", label: "Alignable", weight: 4 },
  { domain: "manta.com", label: "Manta", weight: 4 },
  { domain: "superpages.com", label: "Superpages", weight: 4 },
  { domain: "citysearch.com", label: "Citysearch", weight: 3 },
  { domain: "hotfrog.com", label: "Hotfrog", weight: 3 },
  { domain: "chamberofcommerce.com", label: "ChamberofCommerce.com", weight: 4 },
  { domain: "brownbook.net", label: "Brownbook", weight: 2 },
  { domain: "merchantcircle.com", label: "MerchantCircle", weight: 2 },
];

function matchDirectory(domain: string): Directory | undefined {
  return DIRECTORIES.find((d) => domain === d.domain || domain.endsWith(`.${d.domain}`));
}

export interface CitationOptions {
  business: BusinessInput;
  provider: SerpProvider;
  /** Location string passed through to the SERP provider. */
  location: string;
}

export async function runCitationSweep({
  business,
  provider,
  location,
}: CitationOptions): Promise<CitationReport> {
  const targetPhone = normalizePhone(business.phone);
  const queries: string[] = [`"${business.name}" "${business.city}"`];

  // A phone-number query is the single best way to surface listings that carry
  // a stale number, so run it whenever we have a number to search for.
  if (targetPhone) queries.push(`"${formatPhone(targetPhone)}"`);

  const settled = await Promise.allSettled(
    queries.map((query) => provider.webSearch({ query, location, limit: 30 })),
  );

  const results: WebResult[] = settled
    .filter((r): r is PromiseFulfilledResult<WebResult[]> => r.status === "fulfilled")
    .flatMap((r) => r.value);

  // Group every hit by the directory it belongs to.
  const byDirectory = new Map<string, WebResult[]>();
  for (const result of results) {
    const directory = matchDirectory(result.domain);
    if (!directory) continue;
    const bucket = byDirectory.get(directory.domain) ?? [];
    bucket.push(result);
    byDirectory.set(directory.domain, bucket);
  }

  const allPhones = new Set<string>();
  const checks: CitationCheck[] = DIRECTORIES.map((directory) => {
    const hits = byDirectory.get(directory.domain) ?? [];

    if (hits.length === 0) {
      return {
        directory: directory.label,
        domain: directory.domain,
        listed: false,
        phonesSeen: [],
        phoneMatches: null,
        nameMatches: null,
        weight: directory.weight,
      };
    }

    // Prefer the hit whose title looks most like the business name.
    const best = [...hits].sort(
      (a, b) => nameSimilarity(b.title, business.name) - nameSimilarity(a.title, business.name),
    )[0];

    const phones = unique(hits.flatMap((hit) => extractPhones(`${hit.title} ${hit.snippet}`)));
    for (const phone of phones) allPhones.add(phone);

    const similarity = nameSimilarity(best.title, business.name);

    return {
      directory: directory.label,
      domain: directory.domain,
      listed: true,
      url: best.link,
      title: best.title,
      snippet: best.snippet,
      phonesSeen: phones,
      phoneMatches: targetPhone && phones.length > 0 ? phones.includes(targetPhone) : null,
      nameVariantSeen: best.title,
      nameMatches: similarity >= 0.6,
      weight: directory.weight,
    };
  });

  if (targetPhone) allPhones.add(targetPhone);

  const inconsistencies = checks.filter(
    (check) => check.listed && (check.phoneMatches === false || check.nameMatches === false),
  ).length;

  return {
    checkedAt: isoNow(),
    queriesUsed: queries.length,
    listedCount: checks.filter((c) => c.listed).length,
    totalChecked: checks.length,
    inconsistencies,
    checks: checks.sort((a, b) => {
      // Unlisted high-weight directories first — those are the actionable ones.
      if (a.listed !== b.listed) return a.listed ? 1 : -1;
      return b.weight - a.weight;
    }),
    phoneVariants: [...allPhones],
    note:
      "Detected from search snippets across two SERP queries, not by reading each listing. " +
      "A directory shown as not listed may still have a listing that simply did not rank for these queries — " +
      "treat it as a prompt to check, not a verdict.",
  };
}

export function buildCitationIssues(report: CitationReport, business: BusinessInput): Issue[] {
  const issues: Issue[] = [];

  const missingImportant = report.checks
    .filter((check) => !check.listed && check.weight >= 7)
    .map((check) => check.directory);

  if (missingImportant.length > 0) {
    issues.push({
      severity: missingImportant.length >= 3 ? "critical" : "warning",
      area: "off-page",
      title: "Missing from major directories",
      detail: `No listing surfaced for ${business.name} on these high-value directories.`,
      observed: missingImportant.join(", "),
    });
  }

  const phoneMismatches = report.checks.filter((check) => check.phoneMatches === false);
  if (phoneMismatches.length > 0) {
    issues.push({
      severity: "critical",
      area: "off-page",
      title: "Phone number disagrees across listings",
      detail:
        "Different numbers on different citations is one of the fastest ways to erode local trust signals.",
      observed: phoneMismatches
        .map((check) => `${check.directory}: ${check.phonesSeen.map(formatPhone).join(", ")}`)
        .join(" · "),
    });
  }

  const nameMismatches = report.checks.filter((check) => check.nameMatches === false);
  if (nameMismatches.length > 0) {
    issues.push({
      severity: "warning",
      area: "off-page",
      title: "Business name varies across listings",
      detail: "Pick one exact legal name and make every citation match it.",
      observed: nameMismatches.map((check) => `${check.directory}: "${check.nameVariantSeen}"`).join(" · "),
    });
  }

  if (report.phoneVariants.length > 1) {
    issues.push({
      severity: "warning",
      area: "off-page",
      title: "More than one phone number in circulation",
      detail: "Consolidate onto a single tracked number, or make sure every variant forwards.",
      observed: report.phoneVariants.map(formatPhone).join(", "),
    });
  }

  return issues;
}
