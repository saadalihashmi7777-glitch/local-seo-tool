import type { LocalCompetitor, LocalPackResult, WebResult } from "../types";
import { domainOf, fetchWithTimeout, isoNow } from "../utils";
import type {
  AiOverviewResult,
  LocalPackOptions,
  SerpProvider,
  WebSearchOptions,
} from "./index";

/** Shapes we actually read out of SerpApi's response. */
interface SerpApiLocalResult {
  position?: number;
  title?: string;
  place_id?: string;
  rating?: number;
  reviews?: number;
  type?: string;
  types?: string[];
  address?: string;
  phone?: string;
  hours?: string;
  description?: string;
  years_in_business?: string;
  service_options?: Record<string, boolean>;
  links?: { website?: string };
  website?: string;
}

interface SerpApiOrganicResult {
  position?: number;
  title?: string;
  link?: string;
  snippet?: string;
}

interface SerpApiReference {
  index?: number;
  title?: string;
  link?: string;
  snippet?: string;
  source?: string;
}

interface SerpApiTextBlock {
  type?: string;
  snippet?: string;
  list?: SerpApiTextBlock[];
}

interface SerpApiAiOverview {
  text_blocks?: SerpApiTextBlock[];
  references?: SerpApiReference[];
  /** Present instead of the content when Google lazy-loads the block. */
  page_token?: string;
  error?: string;
}

interface SerpApiResponse {
  error?: string;
  local_results?: SerpApiLocalResult[] | { places?: SerpApiLocalResult[] };
  organic_results?: SerpApiOrganicResult[];
  related_questions?: { question?: string }[];
  ai_overview?: SerpApiAiOverview;
}

/** Flattens nested AI Overview text blocks into plain prose. */
function flattenBlocks(blocks: SerpApiTextBlock[] | undefined): string {
  if (!blocks) return "";
  return blocks
    .map((block) => [block.snippet ?? "", flattenBlocks(block.list)].filter(Boolean).join(" "))
    .filter(Boolean)
    .join("\n")
    .trim();
}

/**
 * SerpApi returns `local_results` as a bare array for engine=google_local but
 * as `{ places: [...] }` for engine=google. Normalise both.
 */
function extractLocalResults(payload: SerpApiResponse): SerpApiLocalResult[] {
  const results = payload.local_results;
  if (Array.isArray(results)) return results;
  if (results && Array.isArray(results.places)) return results.places;
  return [];
}

function toCompetitor(raw: SerpApiLocalResult, index: number): LocalCompetitor {
  const website = raw.links?.website ?? raw.website;
  const serviceOptions = raw.service_options
    ? Object.entries(raw.service_options)
        .filter(([, enabled]) => enabled)
        .map(([option]) => option.replace(/_/g, " "))
    : undefined;

  return {
    position: raw.position ?? index + 1,
    name: raw.title ?? "Unknown",
    placeId: raw.place_id,
    rating: typeof raw.rating === "number" ? raw.rating : undefined,
    reviews: typeof raw.reviews === "number" ? raw.reviews : undefined,
    primaryCategory: raw.type ?? raw.types?.[0],
    categories: raw.types,
    address: raw.address,
    phone: raw.phone,
    website,
    domain: domainOf(website),
    hours: raw.hours,
    serviceOptions,
    description: raw.description,
    yearsInBusiness: raw.years_in_business,
  };
}

export function createSerpApiProvider(): SerpProvider {
  const apiKey = process.env.SERPAPI_KEY;

  async function call(params: Record<string, string>): Promise<SerpApiResponse> {
    if (!apiKey) {
      throw new Error("SERPAPI_KEY is not set. Add it to .env.local or use SERP_PROVIDER=mock.");
    }
    const url = new URL("https://serpapi.com/search.json");
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    url.searchParams.set("api_key", apiKey);

    const response = await fetchWithTimeout(url.toString(), { timeoutMs: 30_000 });

const rawBody = await response.text();

if (!response.ok) {
  console.error("SERPAPI HTTP ERROR:", response.status, response.statusText);
  console.error("SERPAPI RESPONSE:", rawBody);

  throw new Error(
    `SerpApi returned ${response.status} ${response.statusText}: ${rawBody}`,
  );
}

let payload: SerpApiResponse;

try {
  payload = JSON.parse(rawBody) as SerpApiResponse;
} catch {
  console.error("SERPAPI INVALID JSON:", rawBody);
  throw new Error("SerpApi returned an invalid JSON response.");
}

if (payload.error) {
  console.error("SERPAPI API ERROR:", payload.error);
  throw new Error(`SerpApi: ${payload.error}`);
}

return payload;
  }

  return {
    name: "serpapi",

    async localPack({ keyword, location, limit = 3 }: LocalPackOptions): Promise<LocalPackResult> {
      const serpLocation =
  location.toLowerCase() === "truckee, ca"
    ? "Truckee, California, United States"
    : location;
      const payload = await call({
        engine: "google_local",
        q: keyword,
        location: serpLocation,
        hl: "en",
        gl: "us",
      });

      return {
        provider: "serpapi",
        query: keyword,
        location,
        fetchedAt: isoNow(),
        competitors: extractLocalResults(payload).slice(0, limit).map(toCompetitor),
      };
    },

    async webSearch({ query, location, limit = 20 }: WebSearchOptions): Promise<WebResult[]> {
      const params: Record<string, string> = {
        engine: "google",
        q: query,
        hl: "en",
        gl: "us",
        num: String(Math.min(limit, 100)),
      };
      if (location) params.location = location;

      const payload = await call(params);

      return (payload.organic_results ?? []).slice(0, limit).map((result, index) => ({
        position: result.position ?? index + 1,
        title: result.title ?? "",
        link: result.link ?? "",
        domain: domainOf(result.link) ?? "",
        snippet: result.snippet ?? "",
      }));
    },

    async relatedQuestions({ query, location }: WebSearchOptions): Promise<string[]> {
      const params: Record<string, string> = { engine: "google", q: query, hl: "en", gl: "us" };
      if (location) params.location = location;

      const payload = await call(params);
      return (payload.related_questions ?? [])
        .map((entry) => entry.question)
        .filter((question): question is string => Boolean(question));
    },

    async aiOverview({ query, location }: WebSearchOptions): Promise<AiOverviewResult> {
      const params: Record<string, string> = { engine: "google", q: query, hl: "en", gl: "us" };
      if (location) params.location = location;

      const payload = await call(params);
      let overview = payload.ai_overview;

      if (!overview) {
        return { text: "", present: false, citations: [] };
      }

      // Google lazy-loads the block for some queries; SerpApi then hands back a
      // page_token instead of content. The token is short-lived — the docs say
      // one minute in one place and four in another — so this fires straight
      // away rather than being queued behind other work.
      if (overview.page_token && !overview.text_blocks) {
        try {
          const second = await call({
            engine: "google_ai_overview",
            page_token: overview.page_token,
          });
          overview = second.ai_overview ?? overview;
        } catch (error) {
          return {
            text: "",
            present: true,
            citations: [],
            error: `AI Overview needed a second fetch and it failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          };
        }
      }

      if (overview.error) {
        // Google declining to generate an overview is normal, not a fault.
        return { text: "", present: false, citations: [], error: overview.error };
      }

      const text = flattenBlocks(overview.text_blocks);

      return {
        text,
        present: text.length > 0,
        citations: (overview.references ?? [])
          .map((reference) => ({
            url: reference.link ?? "",
            domain: domainOf(reference.link) ?? reference.source ?? "",
            title: reference.title,
          }))
          .filter((citation) => citation.url),
      };
    },
  };
}
