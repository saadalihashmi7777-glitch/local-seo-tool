import type { AiCitation } from "../types";
import { domainOf, fetchWithTimeout } from "../utils";
import type { AiAnswer, AiSurface, AskOptions } from "./surface";

/**
 * ChatGPT, via the Responses API with the web_search tool.
 *
 * Worth stating plainly in the report: API answers are not identical to what
 * the consumer ChatGPT app shows a customer. This measures the model with
 * search, which is indicative of your visibility — not a screenshot of what a
 * given person sees.
 *
 * Citations come back as `url_citation` annotations on the output text rather
 * than as a separate list.
 */

const ENDPOINT = "https://api.openai.com/v1/responses";

interface OpenAiAnnotation {
  type?: string;
  url?: string;
  title?: string;
}

interface OpenAiContentPart {
  type?: string;
  text?: string;
  annotations?: OpenAiAnnotation[];
}

interface OpenAiOutputItem {
  type?: string;
  content?: OpenAiContentPart[];
}

interface OpenAiResponse {
  error?: { message?: string };
  status?: string;
  output_text?: string;
  output?: OpenAiOutputItem[];
}

export function createOpenAiSurface(): AiSurface {
  const model = process.env.AI_VISIBILITY_OPENAI_MODEL ?? "gpt-5.6";

  return {
    name: "chatgpt",
    label: "ChatGPT (web search)",
    maxUsefulSamples: 5,
    // $10 per 1,000 web search calls.
    costPerCallUsd: 0.01,

    availability() {
      return process.env.OPENAI_API_KEY
        ? {
            ok: true,
            note: `Using ${model} on the Responses API. API answers differ from the consumer app, so treat this as indicative.`,
          }
        : { ok: false, note: "OPENAI_API_KEY is not set." };
    },

    async ask({ query, location }: AskOptions): Promise<AiAnswer> {
      const [city, region] = location.split(",").map((part) => part.trim());

      const response = await fetchWithTimeout(ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          input: query,
          tools: [
            {
              type: "web_search",
              user_location: {
                type: "approximate",
                country: "US",
                city: city || undefined,
                region: region || undefined,
              },
            },
          ],
        }),
        timeoutMs: 90_000,
      });

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        throw new Error(
          `OpenAI returned ${response.status} ${response.statusText}. ${body.slice(0, 200)}`,
        );
      }

      const payload = (await response.json()) as OpenAiResponse;
      if (payload.error) throw new Error(`OpenAI: ${payload.error.message ?? "unknown error"}`);

      const messages = (payload.output ?? []).filter((item) => item.type === "message");
      const parts = messages
        .flatMap((item) => item.content ?? [])
        .filter((part) => part.type === "output_text");

      const text = payload.output_text ?? parts.map((part) => part.text ?? "").join("\n");

      const citations: AiCitation[] = [];
      const seen = new Set<string>();

      for (const part of parts) {
        for (const annotation of part.annotations ?? []) {
          if (annotation.type !== "url_citation" || !annotation.url) continue;
          if (seen.has(annotation.url)) continue;
          seen.add(annotation.url);
          citations.push({
            url: annotation.url,
            domain: domainOf(annotation.url) ?? "",
            title: annotation.title,
          });
        }
      }

      return { text: text.trim(), citations };
    },
  };
}
