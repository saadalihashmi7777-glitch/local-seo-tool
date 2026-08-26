import type { LocalPackResult, WebResult } from "../types";
import { createDataForSeoProvider } from "./dataforseo";
import { createMockProvider } from "./mock";
import { createSerpApiProvider } from "./serpapi";

export interface LocalPackOptions {
  keyword: string;
  location: string;
  limit?: number;
}

export interface WebSearchOptions {
  query: string;
  location?: string;
  limit?: number;
}

/**
 * One interface, three implementations. Swapping providers is an env var, not
 * a rewrite — which matters because SERP pricing changes more often than this
 * tool will.
 */
export interface AiOverviewResult {
  /** Empty string when Google returned no AI Overview for this query. */
  text: string;
  present: boolean;
  citations: { url: string; domain: string; title?: string }[];
  /** Set when the provider could not retrieve it, e.g. an expired page token. */
  error?: string;
}

export interface SerpProvider {
  readonly name: string;
  localPack(options: LocalPackOptions): Promise<LocalPackResult>;
  webSearch(options: WebSearchOptions): Promise<WebResult[]>;
  /** People Also Ask questions for a query. Empty array when none appear. */
  relatedQuestions(options: WebSearchOptions): Promise<string[]>;
  /**
   * Google's AI Overview for a query, with the sources it cites.
   * Not every provider or locale supports this — implementations return
   * `present: false` with a note rather than throwing.
   */
  aiOverview(options: WebSearchOptions): Promise<AiOverviewResult>;
}

export type ProviderName = "serpapi" | "dataforseo" | "mock";

export function getSerpProvider(explicit?: ProviderName): SerpProvider {
  const choice = (explicit ?? process.env.SERP_PROVIDER ?? "mock").toLowerCase();

  switch (choice) {
    case "serpapi":
      return createSerpApiProvider();
    case "dataforseo":
      return createDataForSeoProvider();
    case "mock":
      return createMockProvider();
    default:
      throw new Error(
        `Unknown SERP_PROVIDER "${choice}". Use one of: serpapi, dataforseo, mock.`,
      );
  }
}
