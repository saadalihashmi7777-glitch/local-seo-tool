"use client";

import { useState } from "react";
import AeoPanel from "./AeoPanel";
import AiVisibilityPanel from "./AiVisibilityPanel";
import ContentPanel from "./ContentPanel";
import GmbPanel from "./GmbPanel";
import IssueList from "./IssueList";
import LocalPackPanel from "./LocalPackPanel";
import OffPagePanel from "./OffPagePanel";
import OnPagePanel from "./OnPagePanel";
import ScoreDial from "./ScoreDial";
import { auditFilename, auditToMarkdown } from "@/lib/exportMarkdown";
import type { AuditResult, PriorityAction } from "@/lib/types";

type TabKey =
  | "overview"
  | "local"
  | "on-page"
  | "off-page"
  | "gmb"
  | "aeo"
  | "ai-visibility"
  | "content";

const TABS: { key: TabKey; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "local", label: "Map pack" },
  { key: "on-page", label: "On-page" },
  { key: "off-page", label: "Off-page" },
  { key: "gmb", label: "GMB" },
  { key: "aeo", label: "Answer engines" },
  { key: "ai-visibility", label: "AI visibility" },
  { key: "content", label: "Copy & schema" },
];

const IMPACT_STYLES: Record<PriorityAction["impact"], string> = {
  high: "bg-rose-500/10 text-rose-300",
  medium: "bg-amber-500/10 text-amber-300",
  low: "bg-sky-500/10 text-sky-300",
};

export default function AuditResults({ result }: { result: AuditResult }) {
  const [tab, setTab] = useState<TabKey>("overview");

  const download = (kind: "md" | "json") => {
    const content =
      kind === "md" ? auditToMarkdown(result) : JSON.stringify(result, null, 2);
    const blob = new Blob([content], {
      type: kind === "md" ? "text/markdown" : "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = auditFilename(result, kind);
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rounded-2xl border border-ink-line bg-ink-soft">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-ink-line p-6">
        <div>
          <h2 className="text-lg font-semibold text-white">{result.input.name}</h2>
          <p className="mt-0.5 text-sm text-neutral-400">
            “{result.input.keyword}” in {[result.input.city, result.input.state].filter(Boolean).join(", ")}
            <span className="mx-2 text-neutral-700">·</span>
            {new Date(result.createdAt).toLocaleString()}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => download("md")}
            className="rounded-lg border border-ink-line px-3 py-1.5 text-sm text-neutral-300 hover:bg-white/5 hover:text-white"
          >
            Download report
          </button>
          <button
            onClick={() => download("json")}
            className="rounded-lg border border-ink-line px-3 py-1.5 text-sm text-neutral-300 hover:bg-white/5 hover:text-white"
          >
            JSON
          </button>
        </div>
      </header>

      {result.warnings.length > 0 && (
        <ul className="space-y-1 border-b border-ink-line bg-amber-500/5 px-6 py-4">
          {result.warnings.map((warning, index) => (
            <li key={index} className="text-sm text-amber-300">
              {warning}
            </li>
          ))}
        </ul>
      )}

      <div
        role="tablist"
        aria-label="Audit sections"
        className="scroll-x flex gap-1 border-b border-ink-line px-4 py-2"
      >
        {TABS.map(({ key, label }) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`shrink-0 rounded-lg px-3 py-1.5 text-sm transition ${
              tab === key ? "bg-white text-ink" : "text-neutral-400 hover:bg-white/5 hover:text-white"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="p-6">
        {tab === "overview" && <Overview result={result} />}
        {tab === "local" && <LocalPackPanel result={result} />}
        {tab === "on-page" && <OnPagePanel result={result} />}
        {tab === "off-page" && <OffPagePanel result={result} />}
        {tab === "gmb" && <GmbPanel result={result} />}
        {tab === "aeo" && <AeoPanel result={result} />}
        {tab === "ai-visibility" && <AiVisibilityPanel result={result} />}
        {tab === "content" && <ContentPanel result={result} />}
      </div>
    </div>
  );
}

function Overview({ result }: { result: AuditResult }) {
  const [showBreakdown, setShowBreakdown] = useState(false);
  const { scores, ai, issues } = result;

  const criticalCount = issues.filter((issue) => issue.severity === "critical").length;

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-center justify-center gap-6 rounded-2xl border border-ink-line bg-ink-card p-6 sm:justify-between sm:px-8">
        <ScoreDial score={scores.overall} label="Overall" size={128} />
        <div className="flex flex-wrap justify-center gap-5">
          <ScoreDial score={scores.onPage} label="On-page" measured={scores.measured.onPage} size={84} />
          <ScoreDial score={scores.local} label="Local" measured={scores.measured.local} size={84} />
          <ScoreDial score={scores.gmb} label="GMB" measured={scores.measured.gmb} size={84} />
          <ScoreDial score={scores.offPage} label="Off-page" measured={scores.measured.offPage} size={84} />
          <ScoreDial score={scores.aeo} label="Answer engines" measured={scores.measured.aeo} size={84} />
          <ScoreDial
            score={scores.aiVisibility}
            label="AI visibility"
            measured={scores.measured.aiVisibility}
            size={84}
          />
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="rounded-full bg-rose-500/10 px-3 py-1 text-rose-300">
          {criticalCount} critical
        </span>
        <span className="rounded-full bg-white/5 px-3 py-1 text-neutral-400">
          {issues.length} findings total
        </span>
        <button
          onClick={() => setShowBreakdown((v) => !v)}
          className="text-xs text-neutral-500 underline underline-offset-4 hover:text-neutral-300"
        >
          {showBreakdown ? "Hide" : "Show"} score breakdown ({scores.components.length} checks)
        </button>
      </div>

      {showBreakdown && (
        <section className="scroll-x rounded-xl border border-ink-line">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead className="bg-white/5 text-xs uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="px-4 py-2.5">Pillar</th>
                <th className="px-4 py-2.5">Check</th>
                <th className="px-4 py-2.5 text-right">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-line">
              {scores.components.map((component, index) => {
                const full = component.earned >= component.possible;
                const none = component.earned === 0;
                return (
                  <tr key={index}>
                    <td className="px-4 py-2.5 text-xs text-neutral-500">{component.area}</td>
                    <td className="px-4 py-2.5 text-neutral-300">{component.label}</td>
                    <td
                      className={`px-4 py-2.5 text-right tabular-nums ${
                        full ? "text-emerald-300" : none ? "text-rose-300" : "text-amber-300"
                      }`}
                    >
                      {Math.round(component.earned)}/{component.possible}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      {ai?.executiveSummary && (
        <section className="rounded-xl border border-ink-line bg-ink-card p-5">
          <h3 className="text-sm font-semibold text-white">Summary</h3>
          <p className="mt-2 text-sm leading-relaxed text-neutral-300">{ai.executiveSummary}</p>
        </section>
      )}

      {ai?.priorityActions && ai.priorityActions.length > 0 && (
        <section>
          <h3 className="mb-3 text-sm font-semibold text-white">Do these first</h3>
          <ol className="space-y-3">
            {ai.priorityActions.map((action, index) => (
              <li key={index} className="rounded-xl border border-ink-line bg-ink-card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white/10 text-xs font-semibold text-white">
                    {index + 1}
                  </span>
                  <h4 className="text-sm font-medium text-white">{action.title}</h4>
                  <span className={`rounded-full px-2 py-0.5 text-xs ${IMPACT_STYLES[action.impact]}`}>
                    {action.impact} impact
                  </span>
                  <span className="rounded-full bg-white/5 px-2 py-0.5 text-xs text-neutral-400">
                    {action.effort}
                  </span>
                  <span className="rounded-full bg-white/5 px-2 py-0.5 text-xs text-neutral-400">
                    {action.area}
                  </span>
                </div>
                <p className="mt-2 text-sm text-neutral-400">{action.why}</p>
                <p className="mt-2 rounded-lg bg-black/25 px-3 py-2 text-sm text-neutral-200">
                  {action.how}
                </p>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section>
        <h3 className="mb-3 text-sm font-semibold text-white">All findings</h3>
        <IssueList issues={issues} emptyMessage="No problems detected across the modules that ran." />
      </section>
    </div>
  );
}
