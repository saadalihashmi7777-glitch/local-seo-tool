import type { AuditResult } from "@/lib/types";

/** Map pack competitors, review gap and — once you have two runs — velocity. */
export default function LocalPackPanel({ result }: { result: AuditResult }) {
  const { localPack, reviews, ai } = result;

  if (!localPack) {
    return (
      <p className="rounded-xl border border-ink-line bg-ink-card p-4 text-sm text-neutral-400">
        No map pack data was returned for this run. Check your SERP provider credentials and try
        again.
      </p>
    );
  }

  return (
    <div className="space-y-6">
      {localPack.provider === "mock" && (
        <p className="rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
          These competitors are offline fixtures, not live results. Set <code>SERP_PROVIDER</code> to{" "}
          <code>serpapi</code> or <code>dataforseo</code> for real data.
        </p>
      )}

      <section>
        <h3 className="mb-3 text-sm font-semibold text-white">
          Top {localPack.competitors.length} in the map pack
        </h3>
        <div className="scroll-x rounded-xl border border-ink-line">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-white/5 text-xs uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="px-4 py-2.5">#</th>
                <th className="px-4 py-2.5">Business</th>
                <th className="px-4 py-2.5">Rating</th>
                <th className="px-4 py-2.5">Reviews</th>
                <th className="px-4 py-2.5">Categories</th>
                <th className="px-4 py-2.5">Site</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-line">
              {localPack.competitors.map((competitor) => (
                <tr key={`${competitor.position}-${competitor.name}`} className="align-top">
                  <td className="px-4 py-3 tabular-nums text-neutral-500">{competitor.position}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-white">{competitor.name}</div>
                    {competitor.address && (
                      <div className="text-xs text-neutral-500">{competitor.address}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 tabular-nums text-neutral-300">
                    {competitor.rating ?? "—"}
                  </td>
                  <td className="px-4 py-3 tabular-nums text-neutral-300">
                    {competitor.reviews ?? "—"}
                  </td>
                  <td className="px-4 py-3 text-xs text-neutral-400">
                    {competitor.categories?.join(", ") || competitor.primaryCategory || "—"}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {competitor.website ? (
                      <a
                        href={competitor.website}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="text-sky-300 underline underline-offset-4"
                      >
                        {competitor.domain}
                      </a>
                    ) : (
                      <span className="text-neutral-600">none</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {reviews && (
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Your reviews"
            value={reviews.yourReviews === null ? "not in pack" : String(reviews.yourReviews)}
          />
          <Stat label="Pack median" value={String(reviews.packMedianReviews)} />
          <Stat
            label="To reach median"
            value={reviews.reviewsToMedian === null ? "—" : `+${reviews.reviewsToMedian}`}
            accent={(reviews.reviewsToMedian ?? 0) > 0}
          />
          <Stat
            label="To reach leader"
            value={reviews.reviewsToLeader === null ? "—" : `+${reviews.reviewsToLeader}`}
            accent={(reviews.reviewsToLeader ?? 0) > 0}
          />
        </section>
      )}

      {reviews?.velocity ? (
        <section>
          <h3 className="mb-1 text-sm font-semibold text-white">Review velocity</h3>
          <p className="mb-3 text-xs text-neutral-500">{reviews.velocity.note}</p>
          <div className="scroll-x rounded-xl border border-ink-line">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="bg-white/5 text-xs uppercase tracking-wide text-neutral-500">
                <tr>
                  <th className="px-4 py-2.5">Business</th>
                  <th className="px-4 py-2.5">Then</th>
                  <th className="px-4 py-2.5">Now</th>
                  <th className="px-4 py-2.5">Change</th>
                  <th className="px-4 py-2.5">Per month</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-line">
                {reviews.velocity.entries.map((entry) => (
                  <tr key={entry.name} className={entry.isYou ? "bg-emerald-500/5" : undefined}>
                    <td className="px-4 py-3 text-white">
                      {entry.name}
                      {entry.isYou && (
                        <span className="ml-2 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-300">
                          you
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-neutral-500">{entry.previousReviews}</td>
                    <td className="px-4 py-3 tabular-nums text-neutral-300">{entry.currentReviews}</td>
                    <td className="px-4 py-3 tabular-nums text-neutral-300">
                      {entry.delta >= 0 ? `+${entry.delta}` : entry.delta}
                    </td>
                    <td className="px-4 py-3 tabular-nums font-medium text-white">
                      {entry.perMonth}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <p className="rounded-xl border border-dashed border-ink-line px-4 py-3 text-sm text-neutral-500">
          Review velocity needs two audits of the same keyword and city taken at least a day apart.
          Run this again next week and the trend appears here.
        </p>
      )}

      {ai?.competitorGap && ai.competitorGap.length > 0 && (
        <section>
          <h3 className="mb-3 text-sm font-semibold text-white">Competitor gap analysis</h3>
          <div className="space-y-3">
            {ai.competitorGap.map((gap, index) => (
              <div key={index} className="rounded-xl border border-ink-line bg-ink-card p-4">
                <h4 className="text-sm font-medium text-white">{gap.competitor}</h4>
                <dl className="mt-2 space-y-2 text-sm">
                  <Row term="They have" description={gap.advantage} />
                  <Row term="You lack" description={gap.yourGap} />
                  <Row term="Do this" description={gap.action} highlight />
                </dl>
              </div>
            ))}
          </div>
        </section>
      )}

      {reviews && reviews.categoryFrequency.length > 0 && (
        <section>
          <h3 className="mb-3 text-sm font-semibold text-white">Categories used by the pack</h3>
          <div className="flex flex-wrap gap-2">
            {reviews.categoryFrequency.map((entry) => (
              <span
                key={entry.category}
                className="rounded-full border border-ink-line px-3 py-1 text-xs text-neutral-300"
              >
                {entry.category}
                <span className="ml-1.5 text-neutral-600">×{entry.count}</span>
              </span>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-xl border border-ink-line bg-ink-card px-4 py-3">
      <p className="text-xs uppercase tracking-wide text-neutral-500">{label}</p>
      <p className={`mt-1 text-xl font-semibold ${accent ? "text-amber-300" : "text-white"}`}>
        {value}
      </p>
    </div>
  );
}

function Row({
  term,
  description,
  highlight,
}: {
  term: string;
  description: string;
  highlight?: boolean;
}) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
      <dt className="w-24 shrink-0 text-xs uppercase tracking-wide text-neutral-600">{term}</dt>
      <dd className={highlight ? "text-emerald-300" : "text-neutral-400"}>{description}</dd>
    </div>
  );
}
