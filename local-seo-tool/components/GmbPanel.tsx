"use client";

import CopyButton from "./CopyButton";
import type { AuditResult } from "@/lib/types";

/** The Google Business Profile plan: categories, attributes, description, posts. */
export default function GmbPanel({ result }: { result: AuditResult }) {
  const gmb = result.ai?.gmb;

  if (!gmb) {
    return (
      <p className="rounded-xl border border-ink-line bg-ink-card p-4 text-sm text-neutral-400">
        The analysis step did not complete, so there is no GMB plan for this run. The measured data
        on the other tabs is unaffected.
      </p>
    );
  }

  const descriptionLength = gmb.businessDescription.length;

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-ink-line bg-ink-card p-4">
        <h3 className="text-sm font-semibold text-white">Primary category</h3>
        <p className="mt-1 text-lg text-emerald-300">{gmb.primaryCategoryRecommendation}</p>
        {result.input.category && (
          <p className="mt-1 text-xs text-neutral-500">Currently set to: {result.input.category}</p>
        )}
      </section>

      <div className="grid gap-4 sm:grid-cols-2">
        <TagSection title="Secondary categories to add" items={gmb.secondaryCategories} />
        <TagSection title="Attributes to enable" items={gmb.attributesToAdd} />
      </div>

      <TagSection title="Services to list" items={gmb.servicesToAdd} />

      <section className="rounded-xl border border-ink-line bg-ink-card p-4">
        <div className="mb-2 flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-white">Business description</h3>
          <div className="flex items-center gap-2">
            <span
              className={`text-xs tabular-nums ${
                descriptionLength > 750 ? "text-rose-300" : "text-neutral-500"
              }`}
            >
              {descriptionLength}/750
            </span>
            <CopyButton value={gmb.businessDescription} />
          </div>
        </div>
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-neutral-300">
          {gmb.businessDescription}
        </p>
      </section>

      {gmb.postIdeas.length > 0 && (
        <section>
          <h3 className="mb-3 text-sm font-semibold text-white">Google post ideas</h3>
          <div className="space-y-3">
            {gmb.postIdeas.map((post, index) => (
              <article key={index} className="rounded-xl border border-ink-line bg-ink-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <h4 className="text-sm font-medium text-white">{post.title}</h4>
                  <CopyButton value={`${post.title}\n\n${post.body}\n\n${post.cta}`} />
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-neutral-400">
                  {post.body}
                </p>
                <p className="mt-2 text-xs font-medium text-emerald-300">CTA: {post.cta}</p>
              </article>
            ))}
          </div>
        </section>
      )}

      {gmb.qAndA.length > 0 && (
        <section>
          <h3 className="mb-3 text-sm font-semibold text-white">
            Questions to seed on your profile
          </h3>
          <div className="space-y-2">
            {gmb.qAndA.map((entry, index) => (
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

      {gmb.photoGuidance.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-semibold text-white">Photo guidance</h3>
          <ul className="space-y-2">
            {gmb.photoGuidance.map((item, index) => (
              <li
                key={index}
                className="flex gap-2.5 rounded-lg border border-ink-line bg-ink-card px-4 py-3 text-sm text-neutral-300"
              >
                <span aria-hidden className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                {item}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-xl border border-ink-line bg-ink-card p-4">
        <h3 className="text-sm font-semibold text-white">Review strategy</h3>
        <p className="mt-2 text-sm leading-relaxed text-neutral-400">{gmb.reviewStrategy}</p>
      </section>
    </div>
  );
}

function TagSection({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <section className="rounded-xl border border-ink-line bg-ink-card p-4">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-white">{title}</h3>
        <CopyButton value={items.join("\n")} label="Copy all" />
      </div>
      <div className="flex flex-wrap gap-2">
        {items.map((item) => (
          <span
            key={item}
            className="rounded-full border border-ink-line bg-white/5 px-3 py-1 text-xs text-neutral-300"
          >
            {item}
          </span>
        ))}
      </div>
    </section>
  );
}
