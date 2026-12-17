import { Badge } from "@/components/ui/badge"
import type { Locale } from "@/lib/i18n/utils"

type PublicationBadgeProps = {
  status: "draft" | "published"
  publishedAt: string | null
  updatedAt: string
  locale: Locale
  hasPendingChanges?: boolean
  unpublishedLabel?: string
}

export function PublicationBadge({ status, publishedAt, updatedAt, locale, hasPendingChanges: pendingChanges, unpublishedLabel }: PublicationBadgeProps) {
  const hasPendingChanges = pendingChanges ?? (status === "published" && publishedAt !== null && updatedAt > publishedAt)

  if (hasPendingChanges) {
    return (
      <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300">
        {locale === "zh" ? "已发布，有待发布更改" : "Published, changes pending"}
      </Badge>
    )
  }

  if (status === "published") {
    return (
      <Badge variant="outline" className="border-emerald-300 bg-emerald-100 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-200">
        {locale === "zh" ? "已发布" : "Published"}
      </Badge>
    )
  }

  return (
    <Badge variant="outline" className="border-violet-300 bg-violet-100 text-violet-900 dark:border-violet-700 dark:bg-violet-950 dark:text-violet-200">
      {unpublishedLabel ?? (locale === "zh" ? "草稿" : "Draft")}
    </Badge>
  )
}
