import { Mail } from "lucide-react"
import type { ReactNode } from "react"
import { Badge } from "@/components/ui/badge"
import type { CFPPolicy, getCFPGuide } from "@/lib/cfp/settings"
import { getCFPState } from "@/lib/cfp/settings"
import { ContentMarkdown } from "./content-markdown"

export const cfpGuideId = "cfp-guide"

export function CFPPolicyStatus({ policy, locale }: { policy: CFPPolicy; locale: "en" | "zh" }) {
  const state = getCFPState(policy)
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
    <Badge variant="outline">{state === "open" ? (locale === "zh" ? "征稿开放中" : "CFP open") : state === "expired" ? (locale === "zh" ? "征稿已截止" : "CFP deadline passed") : (locale === "zh" ? "征稿已关闭" : "CFP closed")}</Badge>
    <span className="text-muted-foreground">{policy.deadline ? <>
      {locale === "zh" ? "截止：" : "Deadline: "}<time dateTime={`${policy.deadline}T23:59:59+08:00`}>{policy.deadline} 23:59 (UTC+8)</time>
    </> : (locale === "zh" ? "截止日期待公布" : "Deadline to be announced")}</span>
  </div>
}

export function CFPPolicyGuide({ guide, locale, children, className = "mt-8 border-t pt-6 sm:mt-10 sm:pt-8" }: { guide: NonNullable<ReturnType<typeof getCFPGuide>>; locale: "en" | "zh"; children?: ReactNode; className?: string }) {
  const { intro, requirements, reviewNotes, contactEmail } = guide
  const headingId = `${cfpGuideId}-heading`
  return <section id={cfpGuideId} aria-labelledby={headingId} tabIndex={-1} className={`scroll-mt-24 space-y-5 ${className}`}>
    <h2 id={headingId} className="text-xl font-semibold">{locale === "zh" ? "征稿说明" : "CFP guide"}</h2>
    {intro && <ContentMarkdown text={intro} nested />}
    {requirements && <div className="space-y-3 border-t pt-5">
      <h3 className="text-lg font-semibold">{locale === "zh" ? "提交要求" : "Submission requirements"}</h3>
      <ContentMarkdown text={requirements} nested />
    </div>}
    {reviewNotes && <div className="space-y-3 border-t pt-5">
      <h3 className="text-lg font-semibold">{locale === "zh" ? "审核及结果通知" : "Review and result notification"}</h3>
      <ContentMarkdown text={reviewNotes} nested />
    </div>}
    {contactEmail && <p className="flex items-start gap-2 text-sm leading-6">
      <Mail aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0">
        <span className="font-medium">{locale === "zh" ? "投稿咨询：" : "Proposal inquiries: "}</span>
        <a href={`mailto:${contactEmail}`} className="[overflow-wrap:anywhere] text-emerald-700 underline underline-offset-4 dark:text-emerald-400">{contactEmail}</a>
      </span>
    </p>}
    {children}
  </section>
}
