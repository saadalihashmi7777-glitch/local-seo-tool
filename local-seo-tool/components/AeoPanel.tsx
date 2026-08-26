"use client";

import CopyButton from "./CopyButton";
import type { AuditResult } from "@/lib/types";

const INTENT_STYLES: Record<string, string> = {
  local: "bg-sky-500/10 text-sky-300",
  hybrid: "bg-violet-500/10 text-violet-300",
  informational: "bg-emerald-500/10 text-emerald-300",
  branded: "bg-neutral-500/15 text-neutral-300",
};

/** Answer-engine readiness: query intent, question coverage, opening quality. */
export default function AeoPanel({ result }: { result: AuditResult }) {
  const { aeo, ai } = result;

  if (!aeo) {
    return (
      <p className="rounded-xl border border-ink-line bg-ink-card p-4 text-sm text-neutral-400">
        The answer-engine audit did not complete on this run.
      </p>
    );
  }

  const uncovered = aeo.questions.filter((question) => !question.covered);
  const covered = aeo.questions.filter((question) => question.covered);
  const readiness = aeo.readiness;

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-ink-line bg-ink-card p-4">
        <h3 className="text-sm font-semibold text-white">What this does and does not check</h3>
        <p className="mt-2 text-sm leading-relaxed text-neutral-400">
          No FAQ, HowTo or speakable markup is checked here. Google stopped showing FAQ rich
          results on 7 May 2026 and removed the documentation the following month, HowTo was
          deprecated in 2023, and speakable is limited to news publishers. Google&apos;s own
          guidance says generative AI features need no special markup at all. What is left — and
          what this measures — is whether your page answers the questions people ask, states things
          plainly up front, and stays current.
        </p>
      </section>

      <section>
        <h3 className="mb-3 text-sm font-semibold text-white">Query set by intent</h3>
        <div className="space-y-2">
          {aeo.queries.map((query) => (
            <div key={query.query} className="rounded-xl border border-ink-line bg-ink-card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-xs ${
                    INTENT_STYLES[query.intent] ?? "bg-white/5 text-neutral-400"
                  }`}
                >
                  {query.intent}
                </span>
                <span className="font-mono text-sm text-white">{query.query}</span>
              </div>
              <p className="mt-1.5 text-sm text-neutral-500">{query.rationale}</p>
            </div>
          ))}
        </div>
      </section>

      {readiness && (
        <section>
          <h3 className="mb-3 text-sm font-semibold text-white">
            Answer readiness of the opening third
          </h3>
          <div className="grid gap-2 sm:grid-cols-2">
            <Check label="Opens with a definitive statement" ok={readiness.hasDefinitiveOpening} />
            <Check label="Business name in the opening" ok={readiness.nameInOpening} />
            <Check label="City in the opening" ok={readiness.cityInOpening} />
            <Check
              label="Question-shaped headings"
              ok={readiness.questionHeadings.length > 0}
              hint={
                readiness.questionHeadings.length > 0
                  ? `${readiness.questionHeadings.length} found`
                  : undefined
              }
            />
            <Check
              label="Substantial opening"
              ok={readiness.openingWordCount >= 120}
              hint={`${readiness.openingWordCount} words`}
            />
            <Check
              label="Dated and reasonably current"
              ok={readiness.contentAgeDays !== null && readiness.contentAgeDays <= 540}
              hint={
                readiness.contentAgeDays === null
                  ? "no date found"
                  : `${readiness.contentAgeDays} days old`
              }
            />
          </div>

          {readiness.contentSample && (
            <div className="mt-3 rounded-xl border border-ink-line bg-ink-card p-4">
              <p className="text-xs uppercase tracking-wide text-neutral-500">
                Your opening, as crawled
              </p>
              <p className="mt-2 text-sm italic leading-relaxed text-neutral-400">
                {readiness.contentSample.slice(0, 400)}
                {readiness.contentSample.length > 400 && "…"}
              </p>
            </div>
          )}
        </section>
      )}

      {ai?.answerEngine?.openingRewrite && (
        <section className="rounded-xl border border-ink-line bg-ink-card p-4">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-white">Suggested opening</h3>
            <CopyButton value={ai.answerEngine.openingRewrite} />
          </div>
          <p className="text-sm leading-relaxed text-emerald-200">
            {ai.answerEngine.openingRewrite}
          </p>
        </section>
      )}

      <section>
        <h3 className="mb-1 text-sm font-semibold text-white">
          Question coverage — {aeo.coveredCount} of {aeo.questions.length}
        </h3>
        <p className="mb-3 text-xs text-neutral-500">{aeo.note}</p>

        {uncovered.length > 0 && (
          <div className="mb-4">
            <h4 className="mb-2 text-sm text-rose-300">Not answered on your page</h4>
            <ul className="space-y-1.5">
              {uncovered.map((question) => (
                <li
                  key={question.question}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-ink-line bg-ink-card px-4 py-2.5"
                >
                  <span className="text-sm text-neutral-200">{question.question}</span>
                  {question.source === "people-also-ask" && (
                    <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-xs text-amber-300">
                      People Also Ask
                    </span>
                  )}
                  <span className="ml-auto text-xs tabular-nums text-neutral-600">
                    overlap {question.overlap}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {covered.length > 0 && (
          <div>
            <h4 className="mb-2 text-sm text-emerald-300">Already covered</h4>
            <ul className="space-y-1.5">
              {covered.map((question) => (
                <li
                  key={question.question}
                  className="rounded-lg border border-ink-line bg-ink-card px-4 py-2.5 text-sm text-neutral-300"
                >
                  {question.question}
                  {question.matchedHeading && (
                    <span className="ml-2 text-xs text-neutral-600">
                      → &ldquo;{question.matchedHeading}&rdquo;
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {ai?.answerEngine?.priorityAnswers && ai.answerEngine.priorityAnswers.length > 0 && (
        <section>
          <div className="mb-3 flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-white">Answers ready to publish</h3>
            <CopyButton
              value={ai.answerEngine.priorityAnswers
                .map((entry) => `## ${entry.question}\n\n${entry.answer}`)
                .join("\n\n")}
              label="Copy all"
            />
          </div>
          <div className="space-y-2">
            {ai.answerEngine.priorityAnswers.map((entry, index) => (
              <details key={index} className="rounded-xl border border-ink-line bg-ink-card p-4">
                <summary className="cursor-pointer text-sm font-medium text-white">
                  {entry.question}
                </summary>
                <p className="mt-2 text-sm leading-relaxed text-neutral-300">{entry.answer}</p>
              </details>
            ))}
          </div>
        </section>
      )}

      {ai?.answerEngine?.contentGaps && ai.answerEngine.contentGaps.length > 0 && (
        <section className="rounded-xl border border-ink-line bg-ink-card p-4">
          <h3 className="mb-2 text-sm font-semibold text-white">Content gaps</h3>
          <ul className="space-y-1.5">
            {ai.answerEngine.contentGaps.map((gap, index) => (
              <li key={index} className="text-sm text-neutral-300">
                · {gap}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Check({ label, ok, hint }: { label: string; ok: boolean; hint?: string }) {
  return (
    <div className="flex items-start gap-2.5 rounded-lg border border-ink-line bg-ink-card px-3 py-2">
      <span aria-hidden className={`mt-0.5 text-sm font-bold ${ok ? "text-emerald-300" : "text-rose-300"}`}>
        {ok ? "✓" : "✕"}
      </span>
      <div className="min-w-0">
        <p className="text-sm text-neutral-200">{label}</p>
        {hint && <p className="truncate text-xs text-neutral-600">{hint}</p>}
      </div>
    </div>
  );
}
