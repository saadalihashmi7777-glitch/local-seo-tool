"use client";

import { useState } from "react";
import type { AiSurfaceResult, AuditResult } from "@/lib/types";

/** Visibility inside AI answers, reported as sampled rates rather than yes/no. */
export default function AiVisibilityPanel({ result }: { result: AuditResult }) {
  const report = result.aiVisibility;

  if (!report) {
    return (
      <p className="rounded-xl border border-ink-line bg-ink-card p-4 text-sm text-neutral-400">
        The AI visibility check did not run on this audit.
      </p>
    );
  }

  if (!report.enabled) {
    return (
      <div className="rounded-xl border border-dashed border-ink-line p-6">
        <p className="text-sm text-neutral-300">{report.note}</p>
        <p className="mt-2 text-xs text-neutral-600">
          It is off by default because it is the only module that multiplies its cost by the sample
          count — every prompt is asked several times per surface, on purpose.
        </p>
      </div>
    );
  }

  const active = report.surfaces.filter((surface) => surface.available);

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-ink-line bg-ink-card p-4">
        <h3 className="text-sm font-semibold text-white">How to read these numbers</h3>
        <p className="mt-2 text-sm leading-relaxed text-neutral-400">{report.note}</p>
        <p className="mt-2 text-xs text-neutral-600">
          {report.totalSamples} samples · estimated cost ${report.estimatedCostUsd} · these are
          search-fee estimates from published pricing, not your actual bill.
        </p>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {report.surfaces.map((surface) => (
          <div
            key={surface.surface}
            className="rounded-xl border border-ink-line bg-ink-card px-4 py-3"
          >
            <p className="truncate text-xs uppercase tracking-wide text-neutral-500">
              {surface.label}
            </p>
            {surface.available && surface.mentionRate !== null ? (
              <>
                <p
                  className={`mt-1 text-2xl font-semibold tabular-nums ${
                    surface.mentionRate === 0
                      ? "text-rose-300"
                      : surface.mentionRate >= 0.6
                        ? "text-emerald-300"
                        : "text-amber-300"
                  }`}
                >
                  {Math.round(surface.mentionRate * 100)}%
                </p>
                <p className="text-xs text-neutral-600">
                  mentioned · {surface.samplesRun} samples
                </p>
              </>
            ) : (
              <p className="mt-1 text-sm text-neutral-600">not run</p>
            )}
          </div>
        ))}
      </section>

      {active.length === 0 && (
        <div className="rounded-xl border border-dashed border-ink-line p-6">
          <p className="text-sm text-neutral-300">No surfaces were available on this run.</p>
          <ul className="mt-2 space-y-1">
            {report.surfaces.map((surface) => (
              <li key={surface.surface} className="text-xs text-neutral-500">
                {surface.label}: {surface.note}
              </li>
            ))}
          </ul>
        </div>
      )}

      {active.map((surface) => (
        <SurfaceDetail key={surface.surface} surface={surface} />
      ))}

      {result.ai?.aiVisibility && (
        <section className="space-y-3">
          <div className="rounded-xl border border-ink-line bg-ink-card p-4">
            <h3 className="text-sm font-semibold text-white">Assessment</h3>
            <p className="mt-2 text-sm leading-relaxed text-neutral-300">
              {result.ai.aiVisibility.assessment}
            </p>
          </div>
          {result.ai.aiVisibility.actions.length > 0 && (
            <ol className="space-y-2">
              {result.ai.aiVisibility.actions.map((action, index) => (
                <li
                  key={index}
                  className="flex gap-3 rounded-lg border border-ink-line bg-ink-card px-4 py-3"
                >
                  <span className="text-xs tabular-nums text-neutral-600">{index + 1}</span>
                  <span className="text-sm text-neutral-300">{action}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </div>
  );
}

function SurfaceDetail({ surface }: { surface: AiSurfaceResult }) {
  const [open, setOpen] = useState(false);
  const namedCompetitors = surface.competitorShareOfVoice.filter((entry) => entry.mentions > 0);

  return (
    <section className="rounded-xl border border-ink-line bg-ink-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-white">{surface.label}</h3>
        <span className="text-xs text-neutral-600">
          {surface.samplesRun} samples
          {surface.failedSamples > 0 && ` · ${surface.failedSamples} failed`}
        </span>
      </div>
      <p className="mt-1 text-xs text-neutral-500">{surface.note}</p>

      <div className="mt-3 space-y-2">
        {surface.prompts.map((prompt) => (
          <div key={prompt.query} className="rounded-lg border border-ink-line bg-ink px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-neutral-300">{prompt.query}</span>
              <span className="rounded-full bg-white/5 px-2 py-0.5 text-xs text-neutral-500">
                {prompt.intent}
              </span>
              <span className="ml-auto text-xs tabular-nums text-neutral-400">
                {prompt.mentionRate === null
                  ? "no successful samples"
                  : `${Math.round(prompt.mentionRate * 100)}% mentioned`}
              </span>
            </div>
            <div className="mt-1.5 flex gap-1">
              {prompt.samples.map((sample) => (
                <span
                  key={sample.index}
                  title={
                    sample.ok
                      ? sample.mentionedYou
                        ? "Mentioned"
                        : "Not mentioned"
                      : `Failed: ${sample.error}`
                  }
                  className={`h-1.5 flex-1 rounded-full ${
                    !sample.ok
                      ? "bg-neutral-700"
                      : sample.mentionedYou
                        ? "bg-emerald-400"
                        : "bg-rose-400/60"
                  }`}
                />
              ))}
            </div>
          </div>
        ))}
      </div>

      {namedCompetitors.length > 0 && (
        <div className="mt-4">
          <h4 className="mb-2 text-xs uppercase tracking-wide text-neutral-500">
            Competitor share of voice
          </h4>
          <div className="space-y-1.5">
            {namedCompetitors.map((entry) => (
              <div key={entry.name} className="flex items-center gap-3">
                <span className="w-40 shrink-0 truncate text-sm text-neutral-300">{entry.name}</span>
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-orange-400"
                    style={{ width: `${entry.rate * 100}%` }}
                  />
                </div>
                <span className="w-10 shrink-0 text-right text-xs tabular-nums text-neutral-400">
                  {Math.round(entry.rate * 100)}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {surface.topCitedDomains.length > 0 && (
        <div className="mt-4">
          <h4 className="mb-2 text-xs uppercase tracking-wide text-neutral-500">
            Sources these answers cited
          </h4>
          <div className="flex flex-wrap gap-2">
            {surface.topCitedDomains.map((entry) => (
              <span
                key={entry.domain}
                className="rounded-full border border-ink-line px-3 py-1 text-xs text-neutral-300"
              >
                {entry.domain}
                <span className="ml-1.5 text-neutral-600">×{entry.count}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      <button
        onClick={() => setOpen((value) => !value)}
        className="mt-3 text-xs text-neutral-500 underline underline-offset-4 hover:text-neutral-300"
      >
        {open ? "Hide" : "Show"} sampled answers
      </button>

      {open && (
        <div className="mt-3 space-y-2">
          {surface.prompts.flatMap((prompt) =>
            prompt.samples.map((sample) => (
              <div
                key={`${prompt.query}-${sample.index}`}
                className="rounded-lg bg-black/30 px-3 py-2"
              >
                <p className="text-xs text-neutral-600">
                  {prompt.query} · sample {sample.index + 1} ·{" "}
                  {sample.ok ? (sample.mentionedYou ? "mentioned" : "not mentioned") : "failed"}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-neutral-400">
                  {sample.ok ? sample.answerExcerpt || "(empty answer)" : sample.error}
                </p>
              </div>
            )),
          )}
        </div>
      )}
    </section>
  );
}
