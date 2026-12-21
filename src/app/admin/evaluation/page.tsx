"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Star } from "lucide-react"
import { useLocale } from "@/lib/i18n/provider"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { EvaluationScoreBadge } from "@/components/admin/evaluation-score"
import { cfp } from "@/lib/i18n/translations"
import { cfpSessionTypes } from "@/lib/cfp/settings"
import type { EvaluationFilters, EvaluationErrorCode, EvaluationProposal, EvaluationWorkspace } from "@/lib/admin/evaluations"
import { listEvaluations, submitEvaluation } from "./actions"

const messages: Record<EvaluationErrorCode, { en: string; zh: string }> = {
  forbidden: { en: "Administrator or reviewer access is required. Please sign in again.", zh: "需要管理员或评审员权限，请重新登录。" },
  invalid: { en: "Add a comment or a rating from 1 to 5 stars.", zh: "请填写评论或选择 1–5 星评分。" },
  not_pending: { en: "This proposal is no longer pending review. Refresh the list.", zh: "该提案已不在待审核状态，请刷新列表。" },
  failed: { en: "Unable to complete the request. Please retry.", zh: "操作失败，请重试。" },
}

function ProposalEvaluation({ proposal, currentUserId, onSaved }: { proposal: EvaluationProposal; currentUserId: string; onSaved: () => Promise<void> }) {
  const locale = useLocale(), zh = locale === "zh"
  const mine = proposal.reviews.find(review => review.reviewerId === currentUserId)
  const [rating, setRating] = useState<number | null>(mine?.rating ?? null)
  const [comment, setComment] = useState(mine?.comment ?? "")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<EvaluationErrorCode | null>(null)
  const [saved, setSaved] = useState(false)
  const pending = useRef(false)
  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (pending.current) return
    pending.current = true; setSaving(true); setError(null); setSaved(false)
    try {
      const result = await submitEvaluation({ sessionId: proposal.id, rating, comment }, currentUserId)
      if (!result.ok) { setError(result.code); return }
      setSaved(true)
      await onSaved()
    } catch { setError("failed") }
    finally { pending.current = false; setSaving(false) }
  }
  return <article className="space-y-4 rounded-xl border bg-card p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1"><h2 className="break-words text-xl font-semibold">{zh && proposal.titleZh ? proposal.titleZh : proposal.title}</h2>
        <p className="text-sm text-muted-foreground">{proposal.speaker} · {proposal.type} · {proposal.duration} {zh ? "分钟" : "min"}</p></div>
      <EvaluationScoreBadge score={proposal} locale={locale} />
    </div>
    <p className="whitespace-pre-wrap break-words">{zh && proposal.abstractZh ? proposal.abstractZh : proposal.abstract}</p>
    {(proposal.outline || proposal.bio) && <details><summary className="cursor-pointer text-sm font-medium">{zh ? "大纲与讲者简介" : "Outline and speaker bio"}</summary>
      {proposal.outline && <p className="mt-3 whitespace-pre-wrap break-words">{proposal.outline}</p>}
      {proposal.bio && <p className="mt-3 whitespace-pre-wrap break-words text-sm text-muted-foreground">{proposal.bio}</p>}
    </details>}
    <form onSubmit={save} className="space-y-3 border-t pt-4">
      <fieldset disabled={saving} className="space-y-2">
        <legend className="text-sm font-medium">{zh ? "你的评分（可选）" : "Your rating (optional)"}</legend>
        <div className="flex flex-wrap gap-2">
          {[1,2,3,4,5].map(value => <label key={value} className={`flex cursor-pointer items-center gap-1 rounded-md border px-2 py-2 ${rating === value ? "border-amber-500 bg-amber-50 dark:bg-amber-950" : ""}`}>
            <input type="radio" name={`rating-${proposal.id}`} value={value} checked={rating === value} onChange={() => { setRating(value); setSaved(false) }} aria-label={zh ? `${value} 星` : `${value} stars`} />
            <span>{value}</span><Star className="size-4 text-amber-600" aria-hidden="true" />
          </label>)}
          <Button type="button" variant="ghost" disabled={rating === null} onClick={() => { setRating(null); setSaved(false) }}>{zh ? "清除评分" : "Clear rating"}</Button>
        </div>
      </fieldset>
      <label htmlFor={`comment-${proposal.id}`} className="block text-sm font-medium">{zh ? "你的评论（可选）" : "Your comment (optional)"}</label>
      <Textarea id={`comment-${proposal.id}`} value={comment} maxLength={5000} rows={3} disabled={saving} onChange={event => { setComment(event.target.value); setSaved(false) }} />
      <p className="text-xs text-muted-foreground">{zh ? "每人每个提案一份评审，可修改。请至少填写评论或评分。" : "One editable evaluation per person per proposal. Add a comment, a rating, or both."}</p>
      {error && <p role="alert" className="text-sm text-red-600">{messages[error][locale]}</p>}
      {saved && <p role="status" className="text-sm text-emerald-700">{zh ? "评审已保存" : "Evaluation saved"}</p>}
      <Button type="submit" disabled={saving || (rating === null && !comment.trim())}>{saving ? (zh ? "保存中…" : "Saving…") : (zh ? "保存评审" : "Save evaluation")}</Button>
    </form>
    <details className="border-t pt-3"><summary className="cursor-pointer text-sm font-medium">{zh ? `内部评审（${proposal.evaluations}）` : `Internal evaluations (${proposal.evaluations})`}</summary>
      {proposal.reviews.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">{zh ? "暂无评审" : "No evaluations yet"}</p> : <ul className="mt-3 space-y-3">
        {proposal.reviews.map(review => <li key={review.reviewerId} className="rounded-md bg-muted p-3 text-sm">
          <p className="font-medium">{review.reviewerName || (zh ? "评审员" : "Reviewer")}{review.rating !== null && ` · ${review.rating} / 5 ★`}</p>
          {review.comment && <p className="mt-1 whitespace-pre-wrap break-words">{review.comment}</p>}
        </li>)}
      </ul>}
    </details>
  </article>
}

export default function EvaluationPage() {
  const locale = useLocale(), zh = locale === "zh"
  const [page, setPage] = useState(1)
  const [filters, setFilters] = useState<EvaluationFilters>({ reviewStatus: "all", type: "all", duration: null })
  const [workspace, setWorkspace] = useState<EvaluationWorkspace | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<EvaluationErrorCode | null>(null)
  const generation = useRef(0)
  const refresh = useCallback(async () => {
    const version = ++generation.current
    setLoading(true); setError(null)
    try {
      const result = await listEvaluations(page, filters)
      if (version !== generation.current) return
      if (result.ok) setWorkspace(result.data)
      else { setError(result.code); if (result.code === "forbidden") setWorkspace(null) }
    } catch { if (version === generation.current) setError("failed") }
    finally { if (version === generation.current) setLoading(false) }
  }, [page, filters])
  const latestRefresh = useRef(refresh)
  function changeFilters(next: EvaluationFilters) {
    generation.current++
    setWorkspace(null); setLoading(true); setError(null); setPage(1); setFilters(next)
  }
  const cancelRequests = useCallback(() => { generation.current++ }, [])
  useEffect(() => {
    latestRefresh.current = refresh
    let active = true
    void Promise.resolve().then(() => { if (active) void refresh() })
    return () => { active = false; cancelRequests() }
  }, [refresh, cancelRequests])
  return <div className="mx-auto max-w-5xl space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold">{zh ? "提案评审" : "Evaluation"}</h1>
      <Button variant="outline" disabled={loading} onClick={() => void refresh()}>{zh ? "刷新" : "Refresh"}</Button></div>
    <p className="text-sm text-muted-foreground">{zh ? "评审所有待审核提案。评论和评分仅管理员及评审员可见，不会发送给讲者。" : "Evaluate all pending proposals. Comments and ratings are internal to administrators and reviewers and are not sent to speakers."}</p>
    <div className="grid gap-4 sm:grid-cols-3">
      <label className="space-y-2 text-sm font-medium" htmlFor="evaluation-review-status">
        <span className="block">{zh ? "评审状态" : "Review status"}</span>
        <select id="evaluation-review-status" className="h-10 w-full rounded-md border bg-background px-3" value={filters.reviewStatus} onChange={event => changeFilters({ ...filters, reviewStatus: event.target.value as EvaluationFilters["reviewStatus"] })}>
          <option value="all">{zh ? "所有待审核提案" : "All pending proposals"}</option>
          <option value="unreviewed">{zh ? "尚无任何评审" : "Not reviewed yet"}</option>
        </select>
      </label>
      <label className="space-y-2 text-sm font-medium" htmlFor="evaluation-type">
        <span className="block">{zh ? "议题类型" : "Talk type"}</span>
        <select id="evaluation-type" className="h-10 w-full rounded-md border bg-background px-3" value={filters.type} onChange={event => changeFilters({ ...filters, type: event.target.value as EvaluationFilters["type"] })}>
          <option value="all">{zh ? "所有类型" : "All types"}</option>
          {cfpSessionTypes.map(type => <option key={type} value={type}>{cfp[type][locale]}</option>)}
        </select>
      </label>
      <label className="space-y-2 text-sm font-medium" htmlFor="evaluation-duration">
        <span className="block">{zh ? "时长" : "Duration"}</span>
        <select id="evaluation-duration" className="h-10 w-full rounded-md border bg-background px-3" value={filters.duration ?? "all"} onChange={event => changeFilters({ ...filters, duration: event.target.value === "all" ? null : Number(event.target.value) as EvaluationFilters["duration"] })}>
          <option value="all">{zh ? "所有时长" : "All durations"}</option>
          {[5,15,30,45,60].map(duration => <option key={duration} value={duration}>{duration} {zh ? "分钟" : "min"}</option>)}
        </select>
      </label>
    </div>
    <p className="text-xs text-muted-foreground">{zh ? "“尚无任何评审”指尚未收到任何评论或评分的提案。" : "“Not reviewed yet” means no one has left a comment or rating."}</p>
    {error && <p role="alert" className="text-red-600">{messages[error][locale]}</p>}
    {loading && <p role="status">{zh ? "加载中…" : "Loading…"}</p>}
    {workspace && <>
      <p className="text-sm text-muted-foreground">{workspace.total} {zh ? "个匹配的待审核提案" : "matching pending proposals"}</p>
      {workspace.proposals.length === 0 && <p>{zh ? "没有符合筛选条件的待审核提案。" : "No pending proposals match these filters."}</p>}
      {workspace.proposals.map(proposal => <ProposalEvaluation key={`${workspace.currentUserId}:${proposal.id}`} proposal={proposal} currentUserId={workspace.currentUserId} onSaved={() => latestRefresh.current()} />)}
      <div className="flex items-center justify-end gap-3">
        <Button variant="outline" disabled={loading || workspace.page <= 1} onClick={() => { setWorkspace(null); setPage(workspace.page-1) }}>{zh ? "上一页" : "Previous"}</Button>
        <span>{workspace.page} / {Math.max(1,Math.ceil(workspace.total/workspace.pageSize))}</span>
        <Button variant="outline" disabled={loading || workspace.page*workspace.pageSize >= workspace.total} onClick={() => { setWorkspace(null); setPage(workspace.page+1) }}>{zh ? "下一页" : "Next"}</Button>
      </div>
    </>}
  </div>
}
