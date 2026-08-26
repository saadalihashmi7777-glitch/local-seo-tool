import IssueList from "./IssueList";
import type { AuditResult } from "@/lib/types";

/** What the crawler actually saw, plus the findings derived from it. */
export default function OnPagePanel({ result }: { result: AuditResult }) {
  const { onPage } = result;

  if (!onPage) {
    return (
      <div className="rounded-xl border border-dashed border-ink-line p-6 text-center">
        <p className="text-sm text-neutral-400">
          No website URL was supplied, so nothing was crawled.
        </p>
        <p className="mt-1 text-xs text-neutral-600">
          Add your page URL and re-run to get findings based on your real markup rather than
          generic advice.
        </p>
      </div>
    );
  }

  const nap = onPage.napOnPage;

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-ink-line bg-ink-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <a
            href={onPage.finalUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="break-all text-sm text-sky-300 underline underline-offset-4"
          >
            {onPage.finalUrl}
          </a>
          <span className="text-xs text-neutral-500">
            HTTP {onPage.statusCode} · {onPage.responseTimeMs} ms · {Math.round(onPage.htmlBytes / 1024)} KB
          </span>
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="Words" value={String(onPage.wordCount)} />
        <Metric label="Internal links" value={String(onPage.links.internal)} />
        <Metric
          label="Images missing alt"
          value={`${onPage.images.missingAlt}/${onPage.images.total}`}
        />
        <Metric
          label="Keyword density"
          value={`${onPage.keywordDensityPct}%`}
          hint={`${onPage.keywordOccurrences} occurrences`}
        />
      </section>

      <section>
        <h3 className="mb-3 text-sm font-semibold text-white">What the crawler found</h3>
        <dl className="divide-y divide-ink-line overflow-hidden rounded-xl border border-ink-line">
          <Detail term="Title" value={onPage.title} meta={`${onPage.titleLength} chars`} />
          <Detail
            term="Meta description"
            value={onPage.metaDescription}
            meta={`${onPage.metaDescriptionLength} chars`}
          />
          <Detail term="H1" value={onPage.h1.join(" | ") || null} meta={`${onPage.h1.length} found`} />
          <Detail
            term="H2s"
            value={onPage.h2.slice(0, 8).join(" · ") || null}
            meta={`${onPage.h2.length} found`}
          />
          <Detail term="Canonical" value={onPage.canonical} />
          <Detail term="Robots meta" value={onPage.robotsMeta ?? "not set"} />
          <Detail
            term="Schema types"
            value={onPage.jsonLd.types.join(", ") || null}
            meta={onPage.jsonLd.hasLocalBusiness ? "LocalBusiness present" : "no LocalBusiness"}
          />
        </dl>
      </section>

      <section>
        <h3 className="mb-3 text-sm font-semibold text-white">Signal checklist</h3>
        <div className="grid gap-2 sm:grid-cols-2">
          <Check label="Keyword in title" ok={onPage.keywordInTitle} />
          <Check label="Keyword in H1" ok={onPage.keywordInH1} />
          <Check label="Keyword in meta description" ok={onPage.keywordInMetaDescription} />
          <Check label="Keyword in first 100 words" ok={onPage.keywordInFirst100Words} />
          <Check label="City in title" ok={onPage.cityInTitle} />
          <Check label="City in H1" ok={onPage.cityInH1} />
          <Check label="City in body copy" ok={onPage.cityOnPage} />
          <Check label="Business name on page" ok={nap.nameFound} />
          <Check
            label="Phone on page"
            ok={nap.phoneFound}
            hint={nap.phonesSeen.length ? nap.phonesSeen.join(", ") : undefined}
          />
          <Check
            label="Phone matches your NAP"
            ok={nap.phoneMatches}
            hint={nap.phoneMatches === null ? "no phone supplied to compare" : undefined}
          />
          <Check
            label="Address on page"
            ok={nap.addressFound}
            hint={nap.addressSimilarity !== null ? `match score ${nap.addressSimilarity}` : undefined}
          />
          <Check label="LocalBusiness schema" ok={onPage.jsonLd.hasLocalBusiness} />
          <Check label="Mobile viewport" ok={onPage.hasViewport} />
          <Check label="Sitemap reachable" ok={onPage.hasSitemap} />
          <Check label="robots.txt reachable" ok={onPage.hasRobotsTxt} />
        </div>
      </section>

      <section>
        <h3 className="mb-3 text-sm font-semibold text-white">
          On-page findings ({onPage.issues.length})
        </h3>
        <IssueList issues={onPage.issues} emptyMessage="No on-page problems detected." />
      </section>
    </div>
  );
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-ink-line bg-ink-card px-4 py-3">
      <p className="text-xs uppercase tracking-wide text-neutral-500">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums text-white">{value}</p>
      {hint && <p className="text-xs text-neutral-600">{hint}</p>}
    </div>
  );
}

function Detail({
  term,
  value,
  meta,
}: {
  term: string;
  value: string | null;
  meta?: string;
}) {
  return (
    <div className="flex flex-col gap-1 bg-ink-card px-4 py-3 sm:flex-row sm:gap-4">
      <dt className="w-40 shrink-0 text-xs uppercase tracking-wide text-neutral-500">{term}</dt>
      <dd className="min-w-0 flex-1 break-words text-sm text-neutral-300">
        {value ?? <span className="text-rose-300">missing</span>}
        {meta && <span className="ml-2 text-xs text-neutral-600">{meta}</span>}
      </dd>
    </div>
  );
}

function Check({
  label,
  ok,
  hint,
}: {
  label: string;
  ok: boolean | null;
  hint?: string;
}) {
  const symbol = ok === null ? "–" : ok ? "✓" : "✕";
  const tone =
    ok === null ? "text-neutral-600" : ok ? "text-emerald-300" : "text-rose-300";

  return (
    <div className="flex items-start gap-2.5 rounded-lg border border-ink-line bg-ink-card px-3 py-2">
      <span aria-hidden className={`mt-0.5 text-sm font-bold ${tone}`}>
        {symbol}
      </span>
      <div className="min-w-0">
        <p className="text-sm text-neutral-200">{label}</p>
        {hint && <p className="truncate text-xs text-neutral-600">{hint}</p>}
      </div>
    </div>
  );
}
