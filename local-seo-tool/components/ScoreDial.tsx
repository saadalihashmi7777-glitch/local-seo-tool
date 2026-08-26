interface Props {
  score: number;
  label: string;
  size?: number;
  /** Renders a muted dash instead of a number when the pillar was not measured. */
  measured?: boolean;
}

function colorFor(score: number): string {
  if (score >= 80) return "#34d399";
  if (score >= 60) return "#fbbf24";
  if (score >= 40) return "#fb923c";
  return "#fb7185";
}

/** Score ring. SVG rather than a div trick so it stays crisp at any size. */
export default function ScoreDial({ score, label, size = 96, measured = true }: Props) {
  const stroke = size >= 90 ? 8 : 6;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const shown = measured ? score : 0;
  const offset = circumference - (shown / 100) * circumference;

  return (
    <div className="flex flex-col items-center gap-2">
      <svg width={size} height={size} role="img" aria-label={`${label}: ${measured ? `${score} out of 100` : "not measured"}`}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth={stroke}
        />
        {measured && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={colorFor(score)}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            style={{ transition: "stroke-dashoffset 700ms ease" }}
          />
        )}
        <text
          x="50%"
          y="50%"
          textAnchor="middle"
          dominantBaseline="central"
          className="fill-white font-semibold"
          style={{ fontSize: size / 3.4 }}
        >
          {measured ? score : "—"}
        </text>
      </svg>
      <span className="text-xs text-neutral-400">{label}</span>
    </div>
  );
}
