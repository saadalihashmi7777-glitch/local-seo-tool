import type {
  BusinessInput,
  CitationReport,
  EntityFacet,
  EntityReport,
  EntityValue,
  Issue,
  LocalPackResult,
  OnPageReport,
} from "./types";
import { formatPhone, nameSimilarity, normalizeBusinessName, normalizePhone } from "./nap";
import { domainOf, isoNow, unique } from "./utils";

/**
 * Entity consistency.
 *
 * The unglamorous foundation under both answer engines and AI visibility: a
 * search or answer system has to be confident that the business on your
 * website, in your schema, in your Google profile and across two dozen
 * directories is one entity. Every divergence — a different name form, a
 * different phone, a category that disagrees with the page — is a reason for
 * it to hedge or pick someone else.
 *
 * This module invents nothing. It collects the same facts from every source
 * already gathered and reports where they disagree.
 */

function findSchemaValue(
  report: OnPageReport | null,
  keys: string[],
): string | undefined {
  if (!report) return undefined;
  // The crawler keeps only a summary of the JSON-LD, so schema name/type come
  // from the fields it did retain.
  for (const key of keys) {
    if (key === "@type" && report.jsonLd.types.length > 0) return report.jsonLd.types[0];
  }
  return undefined;
}

function facet(
  name: string,
  values: (EntityValue | null)[],
  compare: (a: string, b: string) => boolean,
): EntityFacet {
  const present = values.filter((v): v is EntityValue => v !== null && Boolean(v.value.trim()));

  if (present.length < 2) {
    return {
      facet: name,
      values: present,
      consistent: true,
      note:
        present.length === 0
          ? "Not found in any source."
          : `Only found in one place (${present[0].source}), so there is nothing to compare against.`,
    };
  }

  const [first, ...rest] = present;
  const consistent = rest.every((value) => compare(first.value, value.value));

  return { facet: name, values: present, consistent };
}

const looseEqual = (a: string, b: string): boolean =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

export interface EntityOptions {
  business: BusinessInput;
  onPage: OnPageReport | null;
  citations: CitationReport | null;
  localPack: LocalPackResult | null;
}

export function buildEntityReport({
  business,
  onPage,
  citations,
  localPack,
}: EntityOptions): EntityReport {
  const facets: EntityFacet[] = [];

  // --- name ---------------------------------------------------------------
  const nameValues: (EntityValue | null)[] = [
    { source: "Your input", value: business.name },
    onPage?.napOnPage.nameFound
      ? { source: "Website copy", value: business.name }
      : onPage
        ? { source: "Website copy", value: "(not found on the page)" }
        : null,
  ];

  // Directory titles are noisy ("Acme Plumbing - Austin, TX | Yelp"), so only
  // the ones that failed the similarity test are worth surfacing.
  for (const check of citations?.checks ?? []) {
    if (check.listed && check.nameMatches === false && check.nameVariantSeen) {
      nameValues.push({ source: check.directory, value: check.nameVariantSeen });
    }
  }

  facets.push(
    facet("Business name", nameValues, (a, b) => {
      if (b.startsWith("(")) return false;
      return nameSimilarity(a, b) >= 0.6;
    }),
  );

  // --- phone --------------------------------------------------------------
  const targetPhone = normalizePhone(business.phone);
  const phoneValues: (EntityValue | null)[] = [
    targetPhone ? { source: "Your input", value: formatPhone(targetPhone) ?? "" } : null,
    ...(onPage?.napOnPage.phonesSeen ?? []).map((phone) => ({
      source: "Website copy",
      value: formatPhone(phone) ?? phone,
    })),
    ...unique(
      (citations?.checks ?? [])
        .filter((check) => check.listed)
        .flatMap((check) => check.phonesSeen.map((phone) => `${check.directory}|${phone}`)),
    ).map((entry) => {
      const [source, phone] = entry.split("|");
      return { source, value: formatPhone(phone) ?? phone };
    }),
  ];

  facets.push(facet("Phone number", phoneValues, looseEqual));

  // --- category -----------------------------------------------------------
  const schemaType = findSchemaValue(onPage, ["@type"]);
  const packCategories = localPack?.competitors.flatMap((c) => c.categories ?? []) ?? [];
  const dominantPackCategory = packCategories.length > 0 ? mode(packCategories) : undefined;

  facets.push(
    facet(
      "Category",
      [
        business.category ? { source: "Your input", value: business.category } : null,
        schemaType ? { source: "Schema @type", value: schemaType } : null,
        dominantPackCategory
          ? { source: "Most common in the map pack", value: dominantPackCategory }
          : null,
      ],
      // Category names legitimately differ in form between schema types and
      // Google categories ("Plumber" vs "HVACBusiness"), so compare loosely on
      // word overlap rather than demanding an exact string match.
      (a, b) => nameSimilarity(a, b) >= 0.4,
    ),
  );

  // --- website ------------------------------------------------------------
  const inputDomain = domainOf(business.website);
  const crawledDomain = domainOf(onPage?.finalUrl);

  facets.push(
    facet(
      "Website domain",
      [
        inputDomain ? { source: "Your input", value: inputDomain } : null,
        crawledDomain && crawledDomain !== inputDomain
          ? { source: "After redirects", value: crawledDomain }
          : null,
      ],
      looseEqual,
    ),
  );

  // --- description --------------------------------------------------------
  facets.push(
    facet(
      "How the business describes itself",
      [
        onPage?.metaDescription
          ? { source: "Meta description", value: onPage.metaDescription }
          : null,
        onPage?.h1[0] ? { source: "H1", value: onPage.h1[0] } : null,
      ],
      // Different by design — this facet is informational, so never mark it
      // inconsistent. It is here so the model can see the wording side by side.
      () => true,
    ),
  );

  const checkable = facets.filter((f) => !f.note);
  const inconsistent = checkable.filter((f) => !f.consistent);

  return {
    checkedAt: isoNow(),
    facets,
    inconsistentCount: inconsistent.length,
    checkedCount: checkable.length,
    note:
      "Compares the same facts across your input, your page, your structured data, the map pack and your directory listings. " +
      "Directory values come from search snippets, so a listing may hold a value the snippet did not show.",
  };
}

/** Most frequent string in a list. */
function mode(values: string[]): string {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

export function buildEntityIssues(report: EntityReport, business: BusinessInput): Issue[] {
  const issues: Issue[] = [];

  for (const entry of report.facets) {
    if (entry.consistent || entry.note) continue;

    issues.push({
      severity: entry.facet === "Phone number" || entry.facet === "Business name" ? "critical" : "warning",
      area: "entity",
      title: `${entry.facet} is not consistent across sources`,
      detail:
        "Search and answer engines have to be confident these all describe one business. Pick the canonical value and make every source match it.",
      observed: entry.values.map((value) => `${value.source}: "${value.value}"`).join(" · "),
    });
  }

  if (!business.category) {
    issues.push({
      severity: "info",
      area: "entity",
      title: "No primary category supplied",
      detail:
        "Adding your Google Business Profile category lets the tool check it against what the ranking competitors actually use.",
    });
  }

  const normalized = normalizeBusinessName(business.name);
  if (normalized.split(" ").length > 6) {
    issues.push({
      severity: "warning",
      area: "entity",
      title: "Business name is long enough to get truncated or varied",
      detail:
        "Long names get abbreviated differently by each directory, which is how NAP drift starts. Keep one short canonical form.",
      observed: business.name,
    });
  }

  return issues;
}
