"use client";

import CopyButton from "./CopyButton";
import type { AuditResult } from "@/lib/types";

/** Ready-to-paste on-page copy, plus the generated JSON-LD block. */
export default function ContentPanel({ result }: { result: AuditResult }) {
  const onPage = result.ai?.onPage;
  const current = result.onPage;

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-ink-line bg-ink-card p-4">
        <div className="mb-2 flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-white">LocalBusiness schema</h3>
          <CopyButton value={result.schema} label="Copy JSON-LD" />
        </div>
        <p className="mb-3 text-xs text-neutral-500">
          Built from your form input, so it is valid by construction. Paste it into the{" "}
          <code className="text-neutral-400">&lt;head&gt;</code> of the page.
        </p>
        <div className="scroll-x rounded-lg bg-black/40 p-3">
          <pre className="whitespace-pre text-xs leading-relaxed text-neutral-300">
            {result.schema}
          </pre>
        </div>
      </section>

      {!onPage ? (
        <p className="rounded-xl border border-ink-line bg-ink-card p-4 text-sm text-neutral-400">
          The analysis step did not complete, so no copy was generated. The schema block above is
          still valid — it does not depend on the model.
        </p>
      ) : (
        <>
          <CopyField
            label="Meta title"
            value={onPage.metaTitle}
            currentValue={current?.title ?? undefined}
            ideal={[50, 60]}
          />
          <CopyField
            label="Meta description"
            value={onPage.metaDescription}
            currentValue={current?.metaDescription ?? undefined}
            ideal={[140, 160]}
          />
          <CopyField label="H1" value={onPage.h1} currentValue={current?.h1[0]} />

          <section className="rounded-xl border border-ink-line bg-ink-card p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-white">Page outline</h3>
              <CopyButton value={onPage.h2Outline.map((h) => `## ${h}`).join("\n")} label="Copy all" />
            </div>
            <ol className="space-y-1.5">
              {onPage.h2Outline.map((heading, index) => (
                <li key={index} className="flex gap-3 text-sm text-neutral-300">
                  <span className="tabular-nums text-neutral-600">H2</span>
                  {heading}
                </li>
              ))}
            </ol>
          </section>

          <section className="rounded-xl border border-ink-line bg-ink-card p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-white">Service page copy</h3>
              <CopyButton value={onPage.serviceCopy} />
            </div>
            <div className="whitespace-pre-wrap text-sm leading-relaxed text-neutral-300">
              {onPage.serviceCopy}
            </div>
          </section>

          {onPage.faq.length > 0 && (
            <section>
              <div className="mb-3 flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-white">FAQ block</h3>
                <CopyButton
                  value={onPage.faq.map((f) => `Q: ${f.question}\nA: ${f.answer}`).join("\n\n")}
                  label="Copy all"
                />
              </div>
              <div className="space-y-2">
                {onPage.faq.map((entry, index) => (
                  <details key={index} className="rounded-xl border border-ink-line bg-ink-card p-4">
                    <summary className="cursor-pointer text-sm font-medium text-white">
                      {entry.question}
                    </summary>
                    <p className="mt-2 text-sm leading-relaxed text-neutral-400">{entry.answer}</p>
                  </details>
                ))}
              </div>
            </section>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <ListSection title="Internal links to add" items={onPage.internalLinkIdeas} />
            <ListSection title="Image alt text" items={onPage.imageAltIdeas} />
          </div>
        </>
      )}
    </div>
  );
}

function CopyField({
  label,
  value,
  currentValue,
  ideal,
}: {
  label: string;
  value: string;
  currentValue?: string;
  ideal?: [number, number];
}) {
  const length = value.length;
  const outOfRange = ideal && (length < ideal[0] || length > ideal[1]);

  return (
    <section className="rounded-xl border border-ink-line bg-ink-card p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-white">{label}</h3>
        <div className="flex items-center gap-2">
          {ideal && (
            <span
              className={`text-xs tabular-nums ${outOfRange ? "text-amber-300" : "text-neutral-500"}`}
            >
              {length} chars (target {ideal[0]}–{ideal[1]})
            </span>
          )}
          <CopyButton value={value} />
        </div>
      </div>
      <p className="rounded-lg bg-black/30 px-3 py-2 text-sm text-emerald-200">{value}</p>
      {currentValue && (
        <p className="mt-2 text-xs text-neutral-500">
          <span className="text-neutral-600">Currently: </span>
          {currentValue}
        </p>
      )}
    </section>
  );
}

function ListSection({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <section className="rounded-xl border border-ink-line bg-ink-card p-4">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-white">{title}</h3>
        <CopyButton value={items.join("\n")} label="Copy all" />
      </div>
      <ul className="space-y-1.5">
        {items.map((item, index) => (
          <li key={index} className="text-sm text-neutral-300">
            · {item}
          </li>
        ))}
      </ul>
    </section>
  );
}
