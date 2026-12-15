export function ClusterScoreBar({ score, compact = false }: { score: number; compact?: boolean }) {
  // The track tops out at 6 for a quick comparison. The label always shows the full score.
  const percent = Math.max(4, Math.min(100, (score / 6) * 100));
  const color = score >= 2 ? "bg-red-500" : score > 0 ? "bg-amber-400" : "bg-muted-foreground/30";

  return (
    <div className="flex items-center gap-2">
      <div className={`h-1.5 overflow-hidden rounded-full bg-muted ${compact ? "w-10" : "w-20"}`} aria-hidden="true">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${percent}%` }} />
      </div>
      <span className="font-mono text-xs text-muted-foreground">{score.toFixed(2)}</span>
    </div>
  );
}
