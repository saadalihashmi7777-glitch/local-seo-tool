import type { AiCitation, AiSurfaceName } from "../types";

/** One answer from one AI surface. */
export interface AiAnswer {
  text: string;
  citations: AiCitation[];
  /** True when the surface deliberately produced nothing (e.g. Google chose not to show an AI Overview). */
  empty?: boolean;
}

export interface AskOptions {
  query: string;
  /** "Austin, TX" — passed to surfaces that accept a user location hint. */
  location: string;
}

export interface AiSurface {
  readonly name: AiSurfaceName;
  readonly label: string;

  /**
   * Whether this surface can run, and why not if it cannot. Checked before any
   * calls are made so a missing key costs nothing and reports clearly.
   */
  availability(): { ok: boolean; note: string };

  /**
   * Sampling ceiling. LLM surfaces are non-deterministic and benefit from
   * repeat draws; an AI Overview is a server-side artifact where a second
   * fetch mostly buys you another bill.
   */
  readonly maxUsefulSamples: number;

  /** Published price per call, used only for the run's cost estimate. */
  readonly costPerCallUsd: number;

  ask(options: AskOptions): Promise<AiAnswer>;
}

/** Pulls every http(s) URL out of a blob of text, for surfaces that inline them. */
export function urlsIn(text: string): string[] {
  return [...new Set(text.match(/https?:\/\/[^\s)<>"']+/g) ?? [])];
}
