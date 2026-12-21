import { Star } from "lucide-react"
import type { EvaluationScore } from "@/lib/admin/evaluations"

export function EvaluationScoreBadge({ score, locale }: { score?: EvaluationScore; locale: "en" | "zh" }) {
  const zh = locale === "zh"
  return <span className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-sm">
    <Star className="size-4 text-amber-600" aria-hidden="true" />
    {score?.average != null
      ? `${score.average.toFixed(1)} / 5 · ${score.ratings} ${zh ? "个评分" : "ratings"}`
      : (zh ? "暂无评分" : "Not rated")}
  </span>
}
