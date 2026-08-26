import Anthropic from "@anthropic-ai/sdk";
import type { AiCitation } from "../types";
import { domainOf } from "../utils";
import type { AiAnswer, AiSurface, AskOptions } from "./surface";

/**
 * Claude with the server-side web search tool.
 *
 * Citations are always on for web search and cannot be disabled, which makes
 * this the cleanest of the four surfaces to attribute: every cited URL comes
 * back attached to the text that used it.
 *
 * Search errors arrive as HTTP 200 with an error block inside the content, so
 * the failure path is checked structurally rather than by status code.
 */

const TOOL_VERSION = "web_search_20250305";

export function createClaudeSurface(): AiSurface {
  const model = process.env.AI_VISIBILITY_CLAUDE_MODEL ?? "claude-sonnet-4-5";
  let client: Anthropic | null = null;

  return {
    name: "claude",
    label: "Claude (web search)",
    maxUsefulSamples: 5,
    // $10 per 1,000 searches, plus tokens that this does not attempt to model.
    costPerCallUsd: 0.01,

    availability() {
      return process.env.ANTHROPIC_API_KEY
        ? { ok: true, note: `Using ${model} with the web search tool.` }
        : { ok: false, note: "ANTHROPIC_API_KEY is not set." };
    },

    async ask({ query, location }: AskOptions): Promise<AiAnswer> {
      client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY as string });

      const [city, region] = location.split(",").map((part) => part.trim());

      const message = await client.messages.create({
        model,
        max_tokens: 1500,
        messages: [{ role: "user", content: query }],
        tools: [
          {
            type: TOOL_VERSION,
            name: "web_search",
            max_uses: 4,
            // Localising the search is the point — an un-located query answers
            // for the wrong city and the mention rate becomes meaningless.
            user_location: {
              type: "approximate",
              city: city || undefined,
              region: region || undefined,
              country: "US",
            },
          } as unknown as Anthropic.Tool,
        ],
      });

      const textParts: string[] = [];
      const citations: AiCitation[] = [];
      const seen = new Set<string>();
      let searchFailed: string | null = null;

      for (const block of message.content) {
        if (block.type === "text") {
          textParts.push(block.text);

          // Citations attached to the prose are the highest-signal source:
          // these are the pages the answer actually leaned on.
          const attached = (block as { citations?: unknown[] }).citations ?? [];
          for (const citation of attached) {
            const entry = citation as { type?: string; url?: string; title?: string };
            if (entry.type !== "web_search_result_location" || !entry.url) continue;
            if (seen.has(entry.url)) continue;
            seen.add(entry.url);
            citations.push({
              url: entry.url,
              domain: domainOf(entry.url) ?? "",
              title: entry.title,
            });
          }
        }

        if (block.type === "web_search_tool_result") {
          const content = (block as { content?: unknown }).content;

          // A search error comes back as a single object here rather than an
          // array of results.
          if (!Array.isArray(content)) {
            const error = content as { type?: string; error_code?: string } | undefined;
            if (error?.type === "web_search_tool_result_error") {
              searchFailed = error.error_code ?? "unknown_error";
            }
            continue;
          }

          for (const result of content) {
            const entry = result as { type?: string; url?: string; title?: string };
            if (entry.type !== "web_search_result" || !entry.url) continue;
            if (seen.has(entry.url)) continue;
            seen.add(entry.url);
            citations.push({
              url: entry.url,
              domain: domainOf(entry.url) ?? "",
              title: entry.title,
            });
          }
        }
      }

      if (searchFailed && citations.length === 0) {
        throw new Error(`Claude web search failed: ${searchFailed}`);
      }

      return { text: textParts.join("\n").trim(), citations };
    },
  };
}
