import { SEVERITY_STYLES, type Issue } from "@/lib/types";

interface Props {
  issues: Issue[];
  emptyMessage?: string;
}

export default function IssueList({ issues, emptyMessage = "Nothing flagged here." }: Props) {
  if (issues.length === 0) {
    return <p className="text-sm text-neutral-500">{emptyMessage}</p>;
  }

  return (
    <ul className="space-y-2">
      {issues.map((issue, index) => {
        const style = SEVERITY_STYLES[issue.severity];
        return (
          <li key={index} className="rounded-xl border border-ink-line bg-ink-card p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${style.bg} ${style.text}`}>
                {style.label}
              </span>
              <span className="rounded-full bg-white/5 px-2 py-0.5 text-xs text-neutral-400">
                {issue.area}
              </span>
              <h4 className="text-sm font-medium text-white">{issue.title}</h4>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-neutral-400">{issue.detail}</p>
            {issue.observed && (
              <p className="mt-2 break-words rounded-lg bg-black/30 px-3 py-2 font-mono text-xs text-neutral-500">
                {issue.observed}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
