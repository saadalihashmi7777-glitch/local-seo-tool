import type { LocalCompetitor, LocalPackResult, WebResult } from "../types";
import { isoNow } from "../utils";
import type {
  AiOverviewResult,
  LocalPackOptions,
  SerpProvider,
  WebSearchOptions,
} from "./index";

/**
 * Offline provider. Returns plausible, deterministic data so the whole
 * pipeline — scoring, citation sweep, the UI — can be developed and demoed
 * without spending a single SERP credit.
 *
 * Everything it returns is fabricated. The audit result is tagged with
 * provider "mock" so the UI can say so out loud.
 */

/** Tiny deterministic hash so the same query always yields the same fixture. */
function hash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

const NAME_PARTS_A = ["Summit", "Ironclad", "Blue River", "Anchor", "Redwood", "Copper Peak"];
const NAME_PARTS_B = ["Services", "& Sons", "Pro", "Group", "Co.", "Specialists"];
const STREETS = ["Maple Ave", "Congress St", "Lamar Blvd", "Oak Ridge Rd", "5th Street"];

function makeCompetitor(seed: number, position: number, keyword: string): LocalCompetitor {
  const a = NAME_PARTS_A[(seed + position * 7) % NAME_PARTS_A.length];
  const b = NAME_PARTS_B[(seed + position * 3) % NAME_PARTS_B.length];
  const name = `${a} ${keyword.split(" ").slice(-1)[0]} ${b}`.replace(/\s+/g, " ");
  const reviews = 40 + ((seed + position * 137) % 420);
  const rating = Number((4.1 + ((seed + position * 11) % 9) / 10).toFixed(1));
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  return {
    position,
    name,
    placeId: `mock-place-${seed}-${position}`,
    rating: Math.min(rating, 5),
    reviews,
    primaryCategory: keyword.replace(/\b\w/g, (c) => c.toUpperCase()),
    categories: [
      keyword.replace(/\b\w/g, (c) => c.toUpperCase()),
      position % 2 === 0 ? "Emergency service" : "Contractor",
    ],
    address: `${100 + ((seed + position * 29) % 900)} ${
      STREETS[(seed + position) % STREETS.length]
    }`,
    phone: `(512) 555-0${100 + position}`,
    website: `https://${slug}.example`,
    domain: `${slug}.example`,
    hours: "Open 24 hours",
    serviceOptions: position === 1 ? ["onsite services", "online estimates"] : ["onsite services"],
    description: `Mock competitor ${position} generated offline for local development.`,
    yearsInBusiness: `${5 + (position % 15)}+ years`,
  };
}

const MOCK_DIRECTORIES = [
  { domain: "yelp.com", label: "Yelp" },
  { domain: "bbb.org", label: "BBB" },
  { domain: "yellowpages.com", label: "Yellow Pages" },
  { domain: "facebook.com", label: "Facebook" },
  { domain: "angi.com", label: "Angi" },
  { domain: "mapquest.com", label: "MapQuest" },
];

export function createMockProvider(): SerpProvider {
  return {
    name: "mock",

    async localPack({ keyword, location, limit = 3 }: LocalPackOptions): Promise<LocalPackResult> {
      const seed = hash(`${keyword}|${location}`);
      return {
        provider: "mock",
        query: keyword,
        location,
        fetchedAt: isoNow(),
        competitors: Array.from({ length: limit }, (_, i) =>
          makeCompetitor(seed, i + 1, keyword),
        ),
      };
    },

    async webSearch({ query, limit = 20 }: WebSearchOptions): Promise<WebResult[]> {
      const seed = hash(query);
      // Pull the quoted business name out of the citation-sweep query so the
      // fixture snippets look like real directory listings.
      const quoted = query.match(/"([^"]+)"/)?.[1] ?? "Example Business";

      // Deliberately omit a couple of directories and vary one phone number,
      // so the citation report has something real to flag in local dev.
      const listed = MOCK_DIRECTORIES.filter((_, i) => (seed + i) % 3 !== 0);

      return listed.slice(0, limit).map((directory, index) => {
        const wrongPhone = index === 1;
        const phone = wrongPhone ? "(512) 555-0999" : "(512) 555-0142";
        return {
          position: index + 1,
          title: `${quoted} - ${directory.label}`,
          link: `https://www.${directory.domain}/biz/mock-listing-${index}`,
          domain: directory.domain,
          snippet: `${quoted}, 100 Maple Ave. Phone ${phone}. Mock snippet for offline development.`,
        };
      });
    },

    async relatedQuestions({ query }: WebSearchOptions): Promise<string[]> {
      const subject = query.replace(/"/g, "").trim();
      return [
        `How much does a ${subject} cost?`,
        `How do I choose a good ${subject}?`,
        `Is ${subject} available on weekends?`,
        `How quickly can a ${subject} arrive?`,
        `What should I check before hiring a ${subject}?`,
      ];
    },

    async aiOverview({ query }: WebSearchOptions): Promise<AiOverviewResult> {
      const seed = hash(query);

      // Mirrors the real-world pattern the fixtures exist to exercise: pure
      // local-intent queries usually get no AI Overview, informational ones
      // almost always do. (Whitespark measured 15% vs 92%.)
      const looksLocal = /near me|best .* in |top .* in /i.test(query);
      if (looksLocal && seed % 5 !== 0) {
        return { text: "", present: false, citations: [] };
      }

      const competitor = makeCompetitor(seed, 1, "service");
      return {
        text:
          `When choosing a provider, look at licensing, response time and recent reviews. ` +
          `${competitor.name} is frequently mentioned by local review sites. ` +
          `This is fabricated offline fixture text, not a real AI Overview.`,
        present: true,
        // Deliberately third-party heavy, matching the observed pattern that
        // roughly 60% of local AI Overview citations go to directories and
        // forums rather than to the businesses themselves.
        citations: [
          { url: "https://www.reddit.com/r/mock/comments/1", domain: "reddit.com", title: "Mock thread" },
          { url: "https://www.yelp.com/biz/mock", domain: "yelp.com", title: "Mock Yelp listing" },
          { url: "https://www.thumbtack.com/mock", domain: "thumbtack.com", title: "Mock Thumbtack" },
          { url: `https://${competitor.domain}/`, domain: competitor.domain ?? "", title: competitor.name },
        ],
      };
    },
  };
}
