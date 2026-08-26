import type { LocalCompetitor, LocalPackResult, WebResult } from "../types";
import { domainOf, fetchWithTimeout, isoNow } from "../utils";
import type {
  AiOverviewResult,
  LocalPackOptions,
  SerpProvider,
  WebSearchOptions,
} from "./index";

const BASE = "https://api.dataforseo.com/v3";

interface DfsReference {
  type?: string;
  source?: string;
  domain?: string;
  url?: string;
  title?: string;
  text?: string;
}

interface DfsItem {
  type?: string;
  rank_absolute?: number;
  title?: string;
  place_id?: string;
  cid?: string;
  rating?: { value?: number; votes_count?: number };
  category?: string;
  additional_categories?: string[] | null;
  address?: string;
  phone?: string;
  url?: string;
  domain?: string;
  description?: string;
  snippet?: string;
  work_time?: { work_hours?: unknown };
  /** people_also_ask children */
  items?: (DfsItem & { text?: string; references?: DfsReference[] })[];
  /** ai_overview */
  markdown?: string;
  references?: DfsReference[];
  asynchronous_ai_overview?: boolean;
}

interface DfsResponse {
  status_code: number;
  status_message: string;
  tasks?: {
    status_code: number;
    status_message: string;
    result?: { items?: DfsItem[] }[] | null;
  }[];
}

/**
 * DataForSEO wraps everything in task envelopes and reports errors with 200s,
 * so the status codes have to be checked at three levels.
 */
function unwrap(payload: DfsResponse): DfsItem[] {
  if (payload.status_code !== 20000) {
    throw new Error(`DataForSEO: ${payload.status_message}`);
  }
  const task = payload.tasks?.[0];
  if (!task) throw new Error("DataForSEO returned no task.");
  if (task.status_code !== 20000) {
    throw new Error(`DataForSEO task: ${task.status_message}`);
  }
  return task.result?.[0]?.items ?? [];
}

function toCompetitor(raw: DfsItem, index: number): LocalCompetitor {
  const website = raw.url;
  return {
    position: raw.rank_absolute ?? index + 1,
    name: raw.title ?? "Unknown",
    placeId: raw.place_id ?? raw.cid,
    rating: raw.rating?.value,
    reviews: raw.rating?.votes_count,
    primaryCategory: raw.category,
    categories: [raw.category, ...(raw.additional_categories ?? [])].filter(
      (c): c is string => Boolean(c),
    ),
    address: raw.address,
    phone: raw.phone,
    website,
    domain: domainOf(website) ?? raw.domain,
    description: raw.description,
  };
}

export function createDataForSeoProvider(): SerpProvider {
  const login = process.env.DATAFORSEO_LOGIN;
  const password = process.env.DATAFORSEO_PASSWORD;

  async function post(path: string, body: unknown): Promise<DfsResponse> {
    if (!login || !password) {
      throw new Error(
        "DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD must be set, or use SERP_PROVIDER=mock.",
      );
    }
    const auth = Buffer.from(`${login}:${password}`).toString("base64");
    const response = await fetchWithTimeout(`${BASE}${path}`, {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      timeoutMs: 60_000,
    });
    if (!response.ok) {
      throw new Error(`DataForSEO returned ${response.status} ${response.statusText}.`);
    }
    return (await response.json()) as DfsResponse;
  }

  return {
    name: "dataforseo",

    async localPack({ keyword, location, limit = 3 }: LocalPackOptions): Promise<LocalPackResult> {
      const payload = await post("/serp/google/maps/live/advanced", [
        {
          keyword,
          location_name: location,
          language_code: "en",
          device: "desktop",
          depth: Math.max(limit, 10),
        },
      ]);

      const items = unwrap(payload).filter((item) => item.type === "maps_search" || item.title);

      return {
        provider: "dataforseo",
        query: keyword,
        location,
        fetchedAt: isoNow(),
        competitors: items.slice(0, limit).map(toCompetitor),
      };
    },

    async webSearch({ query, location, limit = 20 }: WebSearchOptions): Promise<WebResult[]> {
      const payload = await post("/serp/google/organic/live/advanced", [
        {
          keyword: query,
          location_name: location ?? "United States",
          language_code: "en",
          device: "desktop",
          depth: Math.min(limit, 100),
        },
      ]);

      return unwrap(payload)
        .filter((item) => item.type === "organic")
        .slice(0, limit)
        .map((item, index) => ({
          position: item.rank_absolute ?? index + 1,
          title: item.title ?? "",
          link: item.url ?? "",
          domain: domainOf(item.url) ?? item.domain ?? "",
          snippet: item.description ?? item.snippet ?? "",
        }));
    },

    async relatedQuestions({ query, location }: WebSearchOptions): Promise<string[]> {
      const payload = await post("/serp/google/organic/live/advanced", [
        {
          keyword: query,
          location_name: location ?? "United States",
          language_code: "en",
          device: "desktop",
          depth: 20,
        },
      ]);

      return unwrap(payload)
        .filter((item) => item.type === "people_also_ask")
        .flatMap((item) => item.items ?? [])
        .map((child) => child.title)
        .filter((question): question is string => Boolean(question));
    },

    async aiOverview({ query, location }: WebSearchOptions): Promise<AiOverviewResult> {
      // Without load_async_ai_overview only cached overviews come back, which
      // means most queries return nothing. It carries a small surcharge that
      // DataForSEO refunds when no overview exists.
      const payload = await post("/serp/google/organic/live/advanced", [
        {
          keyword: query,
          location_name: location ?? "United States",
          language_code: "en",
          device: "desktop",
          depth: 20,
          load_async_ai_overview: true,
        },
      ]);

      const overview = unwrap(payload).find((item) => item.type === "ai_overview");
      if (!overview) return { text: "", present: false, citations: [] };

      const text =
        overview.markdown ??
        (overview.items ?? [])
          .map((element) => element.text ?? element.markdown ?? "")
          .filter(Boolean)
          .join("\n");

      // References appear both at the overview level and per element.
      const references = [
        ...(overview.references ?? []),
        ...(overview.items ?? []).flatMap((element) => element.references ?? []),
      ];

      const seen = new Set<string>();
      const citations = references
        .map((reference) => ({
          url: reference.url ?? "",
          domain: reference.domain ?? domainOf(reference.url) ?? reference.source ?? "",
          title: reference.title,
        }))
        .filter((citation) => {
          if (!citation.url || seen.has(citation.url)) return false;
          seen.add(citation.url);
          return true;
        });

      return { text: text.trim(), present: text.trim().length > 0, citations };
    },
  };
}
