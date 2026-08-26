import Link from "next/link";
import { listAudits } from "@/lib/db";
import type { AuditSummaryRow } from "@/lib/types";

export const dynamic = "force-dynamic";

function scoreColor(score: number): string {
  if (score >= 80) return "text-emerald-300";
  if (score >= 60) return "text-amber-300";
  if (score >= 40) return "text-orange-300";
  return "text-rose-300";
}

/** A skipped pillar shows a dash — a zero here would read as a failing score. */
function PillarCell({ score }: { score: number | null }) {
  return (
    <td className="px-4 py-3 text-right tabular-nums text-neutral-400">
      {score === null ? <span className="text-neutral-700">—</span> : score}
    </td>
  );
}

export default function HistoryPage() {
  let audits: AuditSummaryRow[] = [];
  let error: string | null = null;

  try {
    audits = listAudits(100);
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught);
  }

  return (
    <main className="mx-auto max-w-6xl px-6 py-8">
      <h1 className="text-2xl font-semibold tracking-tight text-white">Audit history</h1>
      <p className="mt-1 text-sm text-neutral-400">
        Stored locally in SQLite. Running the same keyword and city again unlocks review-velocity
        tracking.
      </p>

      {error && (
        <p className="mt-6 rounded-lg bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
          Could not read the audit database: {error}
        </p>
      )}

      {!error && audits.length === 0 && (
        <div className="mt-8 rounded-2xl border border-dashed border-ink-line p-10 text-center">
          <p className="text-sm text-neutral-400">No audits yet.</p>
          <Link
            href="/"
            className="mt-4 inline-block rounded-lg bg-emerald-400 px-4 py-2 text-sm font-medium text-ink hover:bg-emerald-300"
          >
            Run your first audit
          </Link>
        </div>
      )}

      {audits.length > 0 && (
        <div className="scroll-x mt-6 rounded-2xl border border-ink-line">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-white/5 text-xs uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="px-4 py-3">Run</th>
                <th className="px-4 py-3">Business</th>
                <th className="px-4 py-3">Keyword</th>
                <th className="px-4 py-3">City</th>
                <th className="px-4 py-3 text-right">Overall</th>
                <th className="px-4 py-3 text-right">On-page</th>
                <th className="px-4 py-3 text-right">Local</th>
                <th className="px-4 py-3 text-right">Off-page</th>
                <th className="px-4 py-3 text-right">AEO</th>
                <th className="px-4 py-3 text-right">AI vis.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-line">
              {audits.map((audit) => (
                <tr key={audit.id} className="transition hover:bg-white/5">
                  <td className="px-4 py-3 text-neutral-500">
                    <Link href={`/audit/${audit.id}`} className="block">
                      {new Date(audit.createdAt).toLocaleString()}
                    </Link>
                  </td>
                  <td className="px-4 py-3">
                    <Link href={`/audit/${audit.id}`} className="block text-white">
                      {audit.businessName}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-neutral-300">{audit.keyword}</td>
                  <td className="px-4 py-3 text-neutral-400">{audit.city}</td>
                  <td className={`px-4 py-3 text-right font-semibold tabular-nums ${scoreColor(audit.overall)}`}>
                    {audit.overall}
                  </td>
                  <PillarCell score={audit.onPage} />
                  <PillarCell score={audit.local} />
                  <PillarCell score={audit.offPage} />
                  <PillarCell score={audit.aeo} />
                  <PillarCell score={audit.aiVisibility} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
