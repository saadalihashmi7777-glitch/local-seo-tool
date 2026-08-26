import Link from "next/link";
import { notFound } from "next/navigation";
import AuditResults from "@/components/AuditResults";
import { getAudit, getScoreHistory } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function SavedAuditPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const audit = getAudit(id);

  if (!audit) notFound();

  const history = getScoreHistory(audit.input.keyword, audit.input.city, 20);

  return (
    <main className="mx-auto max-w-6xl px-6 py-8">
      <Link
        href="/history"
        className="text-sm text-neutral-500 underline underline-offset-4 hover:text-neutral-300"
      >
        ← Back to history
      </Link>

      <div className="mt-4 space-y-6">
        {history.length > 1 && <ScoreTrend history={history} currentId={audit.createdAt} />}
        <AuditResults result={audit} />
      </div>
    </main>
  );
}

/**
 * Sparkline of overall score across every run of this keyword + city.
 * Inline SVG — no chart dependency for one line.
 */
function ScoreTrend({
  history,
  currentId,
}: {
  history: { createdAt: string; overall: number }[];
  currentId: string;
}) {
  const width = 640;
  const height = 90;
  const padding = 8;

  const points = history.map((entry, index) => {
    const x =
      history.length === 1
        ? width / 2
        : padding + (index / (history.length - 1)) * (width - padding * 2);
    const y = height - padding - (entry.overall / 100) * (height - padding * 2);
    return { x, y, entry };
  });

  const path = points.map((point, i) => `${i === 0 ? "M" : "L"}${point.x},${point.y}`).join(" ");
  const first = history[0];
  const last = history[history.length - 1];
  const delta = last.overall - first.overall;

  return (
    <section className="rounded-2xl border border-ink-line bg-ink-soft p-5">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-sm font-semibold text-white">Overall score across {history.length} runs</h2>
        <span
          className={`text-sm tabular-nums ${
            delta > 0 ? "text-emerald-300" : delta < 0 ? "text-rose-300" : "text-neutral-500"
          }`}
        >
          {delta > 0 ? "+" : ""}
          {delta} since {new Date(first.createdAt).toLocaleDateString()}
        </span>
      </div>
      <div className="scroll-x">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-24 w-full min-w-[420px]"
          role="img"
          aria-label={`Overall score trend across ${history.length} audits`}
        >
          <line
            x1={padding}
            y1={height - padding}
            x2={width - padding}
            y2={height - padding}
            stroke="rgba(255,255,255,0.08)"
          />
          <path d={path} fill="none" stroke="#34d399" strokeWidth="2" strokeLinejoin="round" />
          {points.map((point, index) => (
            <circle
              key={index}
              cx={point.x}
              cy={point.y}
              r={point.entry.createdAt === currentId ? 5 : 3}
              fill={point.entry.createdAt === currentId ? "#ffffff" : "#34d399"}
            >
              <title>
                {new Date(point.entry.createdAt).toLocaleString()}: {point.entry.overall}/100
              </title>
            </circle>
          ))}
        </svg>
      </div>
    </section>
  );
}
