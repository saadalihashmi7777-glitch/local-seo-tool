import type { AuditResult } from "@/lib/types";

/** Citation coverage, NAP consistency and the backlink gap. */
export default function OffPagePanel({ result }: { result: AuditResult }) {
  const { citations, backlinks, entity, ai } = result;

  return (
    <div className="space-y-6">
      {entity && (
        <section>
          <h3 className="mb-1 text-sm font-semibold text-white">
            Entity consistency — {entity.checkedCount - entity.inconsistentCount} of{" "}
            {entity.checkedCount} facets agree
          </h3>
          <p className="mb-3 text-xs text-neutral-500">{entity.note}</p>
          <div className="space-y-2">
            {entity.facets.map((facet) => (
              <div key={facet.facet} className="rounded-xl border border-ink-line bg-ink-card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm font-medium text-white">{facet.facet}</h4>
                  {facet.note ? (
                    <span className="rounded-full bg-white/5 px-2 py-0.5 text-xs text-neutral-500">
                      not comparable
                    </span>
                  ) : (
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${
                        facet.consistent
                          ? "bg-emerald-500/10 text-emerald-300"
                          : "bg-rose-500/10 text-rose-300"
                      }`}
                    >
                      {facet.consistent ? "consistent" : "disagrees"}
                    </span>
                  )}
                </div>
                {facet.note && <p className="mt-1.5 text-xs text-neutral-500">{facet.note}</p>}
                {facet.values.length > 0 && (
                  <dl className="mt-2 space-y-1">
                    {facet.values.map((value, index) => (
                      <div key={index} className="flex flex-col gap-0.5 text-sm sm:flex-row sm:gap-3">
                        <dt className="w-44 shrink-0 text-xs uppercase tracking-wide text-neutral-600">
                          {value.source}
                        </dt>
                        <dd className="min-w-0 break-words text-neutral-300">{value.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {citations ? (
        <>
          <section className="grid gap-3 sm:grid-cols-3">
            <Stat
              label="Directories listed"
              value={`${citations.listedCount}/${citations.totalChecked}`}
            />
            <Stat
              label="Inconsistencies"
              value={String(citations.inconsistencies)}
              accent={citations.inconsistencies > 0}
            />
            <Stat
              label="Phone numbers in circulation"
              value={String(citations.phoneVariants.length)}
              accent={citations.phoneVariants.length > 1}
            />
          </section>

          <p className="rounded-lg bg-white/5 px-4 py-3 text-xs leading-relaxed text-neutral-400">
            {citations.note}
          </p>

          <section>
            <h3 className="mb-3 text-sm font-semibold text-white">Citation sweep</h3>
            <div className="scroll-x rounded-xl border border-ink-line">
              <table className="w-full min-w-[680px] text-left text-sm">
                <thead className="bg-white/5 text-xs uppercase tracking-wide text-neutral-500">
                  <tr>
                    <th className="px-4 py-2.5">Directory</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Name match</th>
                    <th className="px-4 py-2.5">Phone seen</th>
                    <th className="px-4 py-2.5">Priority</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-line">
                  {citations.checks.map((check) => (
                    <tr key={check.domain}>
                      <td className="px-4 py-3">
                        {check.url ? (
                          <a
                            href={check.url}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="text-sky-300 underline underline-offset-4"
                          >
                            {check.directory}
                          </a>
                        ) : (
                          <span className="text-neutral-300">{check.directory}</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs ${
                            check.listed
                              ? "bg-emerald-500/10 text-emerald-300"
                              : "bg-rose-500/10 text-rose-300"
                          }`}
                        >
                          {check.listed ? "found" : "not found"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {check.nameMatches === null ? (
                          <span className="text-neutral-600">—</span>
                        ) : check.nameMatches ? (
                          <span className="text-emerald-300">matches</span>
                        ) : (
                          <span className="text-amber-300">{check.nameVariantSeen}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs">
                        {check.phonesSeen.length === 0 ? (
                          <span className="text-neutral-600">—</span>
                        ) : (
                          <span className={check.phoneMatches === false ? "text-rose-300" : "text-neutral-400"}>
                            {check.phonesSeen.join(", ")}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-neutral-500">{check.weight}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : (
        <p className="rounded-xl border border-ink-line bg-ink-card p-4 text-sm text-neutral-400">
          The citation sweep did not complete on this run.
        </p>
      )}

      <section>
        <h3 className="mb-3 text-sm font-semibold text-white">Backlink gap</h3>
        {backlinks?.enabled ? (
          <div className="space-y-4">
            <div className="scroll-x rounded-xl border border-ink-line">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead className="bg-white/5 text-xs uppercase tracking-wide text-neutral-500">
                  <tr>
                    <th className="px-4 py-2.5">Domain</th>
                    <th className="px-4 py-2.5">Referring domains</th>
                    <th className="px-4 py-2.5">Backlinks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-line">
                  {backlinks.you && (
                    <tr className="bg-emerald-500/5">
                      <td className="px-4 py-3 text-white">
                        {backlinks.you.domain}
                        <span className="ml-2 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-300">
                          you
                        </span>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-neutral-300">
                        {backlinks.you.referringDomains}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-neutral-300">
                        {backlinks.you.backlinks}
                      </td>
                    </tr>
                  )}
                  {backlinks.competitors.map((competitor) => (
                    <tr key={competitor.domain}>
                      <td className="px-4 py-3 text-neutral-300">{competitor.domain}</td>
                      <td className="px-4 py-3 tabular-nums text-neutral-300">
                        {competitor.referringDomains}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-neutral-300">
                        {competitor.backlinks}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {backlinks.gapDomains.length > 0 && (
              <div>
                <h4 className="mb-2 text-sm text-neutral-300">
                  Domains linking to competitors but not to you
                </h4>
                <div className="flex flex-wrap gap-2">
                  {backlinks.gapDomains.map((gap) => (
                    <span
                      key={gap.domain}
                      title={`Links to: ${gap.linksToCompetitors.join(", ")}`}
                      className="rounded-full border border-ink-line px-3 py-1 text-xs text-neutral-300"
                    >
                      {gap.domain}
                      <span className="ml-1.5 text-neutral-600">
                        ×{gap.linksToCompetitors.length}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}
            <p className="text-xs text-neutral-500">{backlinks.note}</p>
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-ink-line p-4 text-sm text-neutral-500">
            {backlinks?.note ?? "Backlink analysis is disabled."}
          </p>
        )}
      </section>

      {ai?.offPage && (
        <section className="space-y-4">
          <div>
            <h3 className="mb-2 text-sm font-semibold text-white">Citation actions</h3>
            <NumberedList items={ai.offPage.citationActions} />
          </div>

          {ai.offPage.backlinkTargets.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-white">Link targets worth pursuing</h3>
              <div className="space-y-2">
                {ai.offPage.backlinkTargets.map((target, index) => (
                  <div key={index} className="rounded-xl border border-ink-line bg-ink-card p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-sm font-medium text-white">{target.target}</h4>
                      <span className="rounded-full bg-white/5 px-2 py-0.5 text-xs text-neutral-400">
                        {target.difficulty}
                      </span>
                    </div>
                    <p className="mt-1.5 text-sm text-neutral-400">{target.angle}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <h3 className="mb-2 text-sm font-semibold text-white">Review acquisition</h3>
            <NumberedList items={ai.offPage.reviewAcquisition} />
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

function NumberedList({ items }: { items: string[] }) {
  if (items.length === 0) return <p className="text-sm text-neutral-500">Nothing suggested.</p>;
  return (
    <ol className="space-y-2">
      {items.map((item, index) => (
        <li key={index} className="flex gap-3 rounded-lg border border-ink-line bg-ink-card px-4 py-3">
          <span className="text-xs tabular-nums text-neutral-600">{index + 1}</span>
          <span className="text-sm text-neutral-300">{item}</span>
        </li>
      ))}
    </ol>
  );
}
