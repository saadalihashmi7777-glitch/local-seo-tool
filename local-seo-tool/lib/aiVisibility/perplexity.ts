import type { AiCitation } from "../types";
import { domainOf, fetchWithTimeout } from "../utils";
import type { AiAnswer, AiSurface, AskOptions } from "./surface";

/**
 * Perplexity, via the Agent API.
 *
 * Deliberately NOT the Sonar chat-completions endpoint. That API is on its way
 * out and its widely-blogged response shape — a top-level `citations` array —
 * does not exist here. On the Agent API citations arrive as a `search_results`
 * item inside `output[]`.
 *
 * Two traps this code works around:
 *   1. Web search is not automatic. A bare request answers ungrounded, so the
 *      tool is both declared and forced.
 *   2. Failures return HTTP 200 with `status: "failed"`. Branching on the HTTP
 *      code alone would silently record an empty answer as a real one.
 */

const ENDPOINT = "https://api.perplexity.ai/v1/agent";

interface PerplexityContentPart {
  type?: string;
  text?: string;
}

interface PerplexityOutputItem {
  type?: string;
  content?: PerplexityContentPart[];
  results?: { url?: string; title?: string; snippet?: string }[];
}

interface PerplexityResponse {
  status?: string;
  error?: { message?: string } | string;
  output?: PerplexityOutputItem[];
  output_text?: string;
}

export function createPerplexitySurface(): AiSurface {
  const model = process.env.AI_VISIBILITY_PERPLEXITY_MODEL ?? "perplexity/sonar";

  return {
    name: "perplexity",
    label: "Perplexity",
    maxUsefulSamples: 5,
    // $0.0025 per web search invocation, the cheapest of the four.
    costPerCallUsd: 0.0025,

    availability() {
      return process.env.PERPLEXITY_API_KEY
        ? { ok: true, note: `Using ${model} on the Agent API.` }
        : { ok: false, note: "PERPLEXITY_API_KEY is not set." };
    },

    async ask({ query, location }: AskOptions): Promise<AiAnswer> {
      const response = await fetchWithTimeout(ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.PERPLEXITY_API_KEY}`,
          "Content-Type": "application/json",
        },
        // The Agent API is strict: any unknown field is a 400, so this body
        // carries nothing speculative.
        body: JSON.stringify({
          model,
          input: `${query} (I am located in ${location}.)`,
          tools: [{ type: "web_search" }],
          tool_choice: { type: "web_search" },
        }),
        timeoutMs: 90_000,
      });

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        throw new Error(
          `Perplexity returned ${response.status} ${response.statusText}. ${body.slice(0, 200)}`,
        );
      }

      const payload = (await response.json()) as PerplexityResponse;

      if (payload.status === "failed" || payload.status === "cancelled") {
        const detail =
          typeof payload.error === "string" ? payload.error : payload.error?.message;
        throw new Error(`Perplexity run ${payload.status}: ${detail ?? "no detail given"}`);
      }

      const text =
        payload.output_text ??
        (payload.output ?? [])
          .filter((item) => item.type === "message")
          .flatMap((item) => item.content ?? [])
          .filter((part) => part.type === "output_text")
          .map((part) => part.text ?? "")
          .join("\n");

      const citations: AiCitation[] = [];
      const seen = new Set<string>();

      for (const item of payload.output ?? []) {
        if (item.type !== "search_results") continue;
        for (const result of item.results ?? []) {
          if (!result.url || seen.has(result.url)) continue;
          seen.add(result.url);
          citations.push({
            url: result.url,
            domain: domainOf(result.url) ?? "",
            title: result.title,
          });
        }
      }

      return { text: text.trim(), citations };
    },
  };
}
