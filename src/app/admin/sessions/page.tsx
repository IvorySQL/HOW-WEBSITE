"use client"

import Link from "next/link"
import { sessionHref } from "@/lib/content/session-details"
import { refreshSessionMedia } from "@/app/admin/actions/publication"
import { useSearchParams } from "next/navigation"
import { ownedProposalPhoto } from "@/lib/cfp/service"
import { isProposalDecision, notificationCsv, topicLabels, topicTypes } from "@/lib/notifications"
import { DirectoryFilter } from "@/components/admin/directory-filter"
import { matchesProposal } from "@/lib/admin/directory-filters"
import type { ProposalReviewStatus } from "@/lib/db/schema"

import { EvaluationScoreBadge } from "@/components/admin/evaluation-score"
import { useLocale } from "@/lib/i18n/provider"
import { isMockMode } from "@/lib/utils"

import { Suspense, useCallback, useEffect, useRef, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { admin as adminT, cfp as cfpT } from "@/lib/i18n/translations"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "sonner"
import { CheckCircle, Clock, XCircle, FileText, Video, Eye, Search, Filter, Download, Copy, ExternalLink, Trash2 } from "lucide-react"
import { unpublishSession } from "@/app/admin/actions/publication"
import { PublicationActions } from "@/components/admin/publication-actions"
import { PublicationBadge } from "@/components/admin/publication-badge"
import { uploadSessionMedia } from "@/lib/admin/session-media"
import { CoSpeakersDetails } from "@/components/cfp/co-speakers-details"
import { loadAdminProposals, proposalsToCSV, type AdminProposal } from "@/lib/admin/proposals"

const mockSessions: AdminProposal[] = [
  { id: "ms1", user_id: "u1", title: "High-Performance JSON Queries in PostgreSQL 18", title_zh: "PostgreSQL 18 高性能 JSON 查询", abstract: "Exploring the new JSON optimizations in PostgreSQL 18, including parallel index scans and improved JSONPath performance.", abstract_zh: "探索 PostgreSQL 18 中新的 JSON 优化，包括并行索引扫描和改进的 JSONPath 性能。", duration: 45, type: "talk", status: "pending", admin_feedback: null, slides_url: null, video_url: null, created_at: "2027-01-15", profiles: { full_name: "Li Wei", company: "Independent" } },
  { id: "ms2", user_id: "u2", title: "Building a Real-Time Analytics Platform with PostgreSQL + ClickHouse", title_zh: "用 PostgreSQL + ClickHouse 构建实时分析平台", abstract: "How we combined PostgreSQL for OLTP with ClickHouse for OLAP using logical replication.", abstract_zh: "如何使用逻辑复制将 PostgreSQL (OLTP) 与 ClickHouse (OLAP) 结合。", duration: 30, type: "talk", status: "pending", admin_feedback: null, slides_url: null, video_url: null, created_at: "2027-01-18", profiles: { full_name: "Wang Fang", company: "Kuaishou" } },
  { id: "ms3", user_id: "u3", title: "PostgreSQL Security Best Practices for Financial Services", title_zh: "金融行业 PostgreSQL 安全最佳实践", abstract: "A comprehensive guide to PostgreSQL security in regulated industries.", abstract_zh: "受监管行业中 PostgreSQL 安全的全面指南。", duration: 45, type: "talk", status: "pending", admin_feedback: null, slides_url: null, video_url: null, created_at: "2027-01-20", profiles: { full_name: "Zhang Qiang", company: "Ping An Technology" } },
  { id: "ms4", user_id: "u4", title: "Full-Text Search Showdown: PostgreSQL vs Elasticsearch", title_zh: "全文搜索对决：PostgreSQL vs Elasticsearch", abstract: "Benchmarking PostgreSQL's built-in full-text search against Elasticsearch.", abstract_zh: "基准测试 PostgreSQL 内置全文搜索与 Elasticsearch。", duration: 30, type: "talk", status: "pending", admin_feedback: null, slides_url: null, video_url: null, created_at: "2027-01-22", profiles: { full_name: "Chen Xiao", company: "Zhihu" } },
  { id: "ms5", user_id: "u5", title: "Hands-On: Containerized PostgreSQL with Kubernetes", title_zh: "动手实践：Kubernetes 上的容器化 PostgreSQL", abstract: "A workshop through deploying PostgreSQL on Kubernetes.", abstract_zh: "在 Kubernetes 上部署 PostgreSQL 的动手实践。", duration: 60, type: "workshop", status: "pending", admin_feedback: null, slides_url: null, video_url: null, created_at: "2027-01-25", profiles: { full_name: "Ma Chao", company: "DaoCloud" } },
  { id: "ms6", user_id: "u6", title: "PostgreSQL in Gaming: Handling Millions of Concurrent Players", title_zh: "PostgreSQL 在游戏行业：处理百万并发玩家", abstract: "How NetEase uses PostgreSQL for 50M+ DAU game state.", abstract_zh: "网易如何使用 PostgreSQL 管理游戏状态。", duration: 45, type: "talk", status: "approved", admin_feedback: "Excellent topic! Very relevant.", slides_url: null, video_url: null, created_at: "2027-01-10", profiles: { full_name: "Huang Wei", company: "NetEase" } },
  { id: "ms7", user_id: "u7", title: "Comparing ORMs for PostgreSQL", title_zh: "PostgreSQL ORM 对比", abstract: "A comparison of TypeScript ORMs.", abstract_zh: "TypeScript ORM 比较。", duration: 30, type: "talk", status: "rejected", admin_feedback: "Too niche for main track.", slides_url: null, video_url: null, created_at: "2027-01-05", profiles: { full_name: "Liu Yang", company: "ByteDance" } },
]



function statusBadge(status: string, locale: "en" | "zh") {
  switch (status) {
    case "confirmed": return <Badge className="border-cyan-300 bg-cyan-100 text-cyan-900 dark:border-cyan-700 dark:bg-cyan-950 dark:text-cyan-200">{cfpT.confirmed[locale]}</Badge>
    case "pending": return <Badge variant="outline" className="border-blue-300 bg-blue-100 text-blue-900 dark:border-blue-700 dark:bg-blue-950 dark:text-blue-200">{cfpT.pending[locale]}</Badge>
    case "approved": return <Badge className="border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{cfpT.approved[locale]}</Badge>
    case "waitlisted": return <Badge className="border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">{cfpT.waitlisted[locale]}</Badge>
    case "rejected": return <Badge variant="destructive">{cfpT.rejected[locale]}</Badge>
    default: return <Badge variant="outline">{status}</Badge>
  }
}

async function fetchSessionData() {
  const supabase = createClient()
  return { sessions: await loadAdminProposals(supabase) }
}

function downloadCsv(csv: string, filename: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }))
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function AdminSessionsPage({ initialProposal = "" }: { initialProposal?: string }) {
  const mock = isMockMode()
  const locale = useLocale()
  const [sessions, setSessions] = useState<AdminProposal[]>(() => mock ? mockSessions.map((session) => ({ ...session, speaker_id: session.status === "approved" ? "mock-speaker-1" : null, publication_status: "draft", published_at: null })) : [])
  const [loading, setLoading] = useState(!mock)
  const [loadError, setLoadError] = useState(false)
  const [filter, setFilter] = useState<"all" | ProposalReviewStatus>(initialProposal ? "all" : "pending")
  const [search, setSearch] = useState(initialProposal)
  const [typeFilter, setTypeFilter] = useState("all")
  const [languageFilter, setLanguageFilter] = useState("all")
  const [publicationFilter, setPublicationFilter] = useState("all")
  const [accountFilter, setAccountFilter] = useState("all")
  const extraFilters = [typeFilter, languageFilter, publicationFilter, accountFilter].some(value => value !== "all")
  const t = (zh: string, en: string) => locale === "zh" ? zh : en
  function clearFilters() {
    setSearch(""); setFilter("all"); setTypeFilter("all"); setLanguageFilter("all"); setPublicationFilter("all"); setAccountFilter("all")
  }
  const [feedback, setFeedback] = useState("")
  const [uploading, setUploading] = useState(false)
  const savingReview = useRef(false)
  const [reviewBusy, setReviewBusy] = useState(false)
  const [sessionToDelete, setSessionToDelete] = useState<AdminProposal | null>(null)

  const loadSessions = useCallback(async () => {
    if (mock) return
    try {
      const data = await fetchSessionData()
      setSessions(data.sessions)
      setLoadError(false)
    } catch {
      setLoadError(true)
      toast.error(locale === "zh" ? "议题加载失败" : "Unable to load proposals")
    }
    setLoading(false)
  }, [locale, mock])

  useEffect(() => {
    if (mock) return
    let cancelled = false
    fetchSessionData()
      .then((data) => { if (!cancelled) { setSessions(data.sessions) } })
      .catch(() => { if (!cancelled) setLoadError(true) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [mock])

  async function updateStatus(id: string, status: ProposalReviewStatus, feedbackText?: string) {
    const current = sessions.find(session => session.id === id)
    if (savingReview.current || !current || current.status === status) return
    if (status === "waitlisted" && current.publication_status === "published") return
    const success = locale === "zh" ? `审核状态已更新：${cfpT[status].zh}` : `Review status updated: ${cfpT[status].en}`
    if (isMockMode()) {
      setSessions(prev => prev.map(s => s.id === id ? {
        ...s,
        status,
        admin_feedback: feedbackText ?? s.admin_feedback,
        ...((status === "approved" || status === "confirmed") ? {} : { speaker_id: null, publication_status: "draft", published_at: null }),
      } : s))
      toast.success(success)
      return
    }
    savingReview.current = true
    setReviewBusy(true)
    try {
      const supabase = createClient()
      if (status !== "approved" && status !== "confirmed" && current.publication_status === "published") {
        const result = await unpublishSession(id)
        if (!result.ok) throw new Error(result.message)
      }
      const update: Record<string, string | null> = { status }
      if (feedbackText !== undefined) update.admin_feedback = feedbackText
      if (status !== "approved" && status !== "confirmed") update.speaker_id = null
      const { data, error } = await supabase.from("sessions").update(update).eq("id", id).eq("status", current.status).select("id").maybeSingle()
      if (error || !data) throw error || new Error("review_status_changed")
      toast.success(success)
      await loadSessions()
    } catch { toast.error(locale === "zh" ? "操作失败，请稍后重试" : "Action failed. Please try again.") }
    finally { savingReview.current = false; setReviewBusy(false) }
  }

  async function deleteSession() {
    if (savingReview.current || !sessionToDelete || sessionToDelete.status !== "rejected") return
    const id = sessionToDelete.id
    savingReview.current = true
    setReviewBusy(true)
    try {
      if (!mock) {
        const { data, error } = await createClient().from("sessions").delete()
          .eq("id", id).eq("status", "rejected").select("id").maybeSingle()
        if (error || !data) throw error || new Error("session_not_deleted")
      }
      setSessions(prev => prev.filter(session => session.id !== id))
      setSessionToDelete(null)
      toast.success(t("议题已删除", "Session deleted"))
    } catch {
      toast.error(t("无法删除议题。请刷新页面，确认议题仍为未录取状态后重试。", "Unable to delete session. Refresh the page and check that it is still declined before trying again."))
    } finally {
      savingReview.current = false
      setReviewBusy(false)
    }
  }

  async function uploadMedia(id: string, file: File, type: "slides" | "video") {
    if (isMockMode()) {
      const fakeUrl = `https://example.com/${type}/${file.name}`
      setSessions(prev => prev.map(s => s.id === id ? { ...s, [type === "slides" ? "slides_url" : "video_url"]: fakeUrl } : s))
      toast.success(type === "slides" ? adminT.pptUploadedDemo[locale] : adminT.videoUploadedDemo[locale])
      return
    }
    setUploading(true)
    try {
      await uploadSessionMedia(createClient(), id, file, type)
      await refreshSessionMedia(id)
      toast.success(type === "slides" ? adminT.pptUploaded[locale] : adminT.videoUploaded[locale])
      await loadSessions()
    } catch { toast.error(locale === "zh" ? "附件上传或保存失败，请重试。" : "Unable to upload or save media. Please try again.") }
    finally { setUploading(false) }
  }

  const filtered = sessions.filter(session => matchesProposal(session, {
    search, status: filter, type: typeFilter, language: languageFilter, publication: publicationFilter, account: accountFilter,
  }))
  async function copySessionUrl(id: string) {
    try {
      await navigator.clipboard.writeText(new URL(sessionHref(id), window.location.origin).href)
      toast.success(t("议题链接已复制", "Session link copied"))
    } catch { toast.error(t("无法复制链接，请打开公开页面并复制地址。", "Could not copy the link. Open the public page and copy its address.")) }
  }
  const guests = filtered.filter(session => session.guest_email)

  function exportGuests() {
    if (!isProposalDecision(filter)) return
    const { csv } = notificationCsv(guests.map(session => ({
      name: session.proposal_details?.full_name || "",
      email: session.guest_email ?? null,
      proposal_title: session.title,
      proposal_status: filter,
      proposal_type: topicTypes.find(type => type === session.type) ?? null,
      proposal_duration: session.duration,
    })), "result", locale === "zh")
    downloadCsv(csv, `how-guest-proposals-${filter}.csv`)
  }

  function exportProposals(scope: "all" | "filtered") {
    const rows = scope === "all" ? sessions : filtered
    if (loading || loadError || reviewBusy || !rows.length) return
    downloadCsv(proposalsToCSV(rows, locale), `how-2027-proposals-${scope}.csv`)
  }

  return (
    <div>
      <Dialog open={!!sessionToDelete} onOpenChange={(open) => { if (!open && !reviewBusy) setSessionToDelete(null) }}>
        <DialogContent showCloseButton={!reviewBusy}>
          <DialogHeader>
            <DialogTitle>{t("删除议题？", "Delete session?")}</DialogTitle>
            <DialogDescription>
              {t("这将永久删除以下未录取议题，此操作无法撤销：", "This will permanently delete the following declined session. This cannot be undone:")}
            </DialogDescription>
          </DialogHeader>
          <p className="break-words font-medium">{sessionToDelete?.title}</p>
          <DialogFooter>
            <Button variant="outline" disabled={reviewBusy} onClick={() => setSessionToDelete(null)}>{t("取消", "Cancel")}</Button>
            <Button variant="destructive" disabled={reviewBusy} onClick={deleteSession}>
              {reviewBusy ? t("删除中…", "Deleting…") : t("删除议题", "Delete session")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <div className="flex items-center justify-between mb-3">
        <h1 className="text-2xl font-bold">{adminT.sessionProposals[locale]}</h1>
        {mock && <Badge variant="outline" className="text-amber-400 border-amber-800">{adminT.demo[locale]}</Badge>}
      </div>
      <p className="text-sm text-muted-foreground mb-6">
        {mock ? adminT.demoMode[locale] : (locale === "zh" ? "讲师提交的议题在这里查看、审核和管理。" : "View, review and manage speaker proposals here.")}
      </p>

      <div className="flex flex-wrap items-center gap-3 mb-6">
        <div className="relative flex-1 max-w-xs">
          <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label={adminT.searchProposals[locale]} placeholder={adminT.searchProposals[locale]} value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
        </div>
        <Select value={filter} onValueChange={(v) => setFilter(v as typeof filter)}>
          <SelectTrigger className="w-40" aria-label={locale === "zh" ? "审核状态" : "Review status"}><Filter className="size-4" /><SelectValue>{filter === "all" ? adminT.all[locale] : cfpT[filter][locale]}</SelectValue></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{adminT.all[locale]}</SelectItem>
            <SelectItem value="pending">{cfpT.pending[locale]}</SelectItem>
            <SelectItem value="approved">{cfpT.approved[locale]}</SelectItem>
            <SelectItem value="confirmed">{cfpT.confirmed[locale]}</SelectItem>
            <SelectItem value="waitlisted">{cfpT.waitlisted[locale]}</SelectItem>
            <SelectItem value="rejected">{cfpT.rejected[locale]}</SelectItem>
          </SelectContent>
        </Select>
        <DirectoryFilter label={t("议题类型", "Talk type")} value={typeFilter} onChange={setTypeFilter} options={[
          { value: "all", label: t("所有议题类型", "All talk types") },
          ...topicTypes.map(value => ({ value, label: topicLabels[value][locale === "zh" ? 0 : 1] })),
        ]} />
        <DirectoryFilter label={t("语言", "Language")} value={languageFilter} onChange={setLanguageFilter} options={[
          { value: "all", label: t("所有语言", "All languages") }, { value: "en", label: "English" }, { value: "zh", label: "中文" }, { value: "unknown", label: t("未指定语言", "Language not specified") },
        ]} />
        <DirectoryFilter label={t("发布状态", "Publication status")} value={publicationFilter} onChange={setPublicationFilter} options={[
          { value: "all", label: t("所有发布状态", "All publication states") }, { value: "published", label: t("已发布", "Published") }, { value: "draft", label: t("未发布", "Not published") },
        ]} />
        <DirectoryFilter label={t("投稿者类型", "Submitter type")} value={accountFilter} onChange={setAccountFilter} options={[
          { value: "all", label: t("所有投稿者", "All submitters") }, { value: "guest", label: t("访客投稿", "Guest submissions") }, { value: "registered", label: t("注册用户投稿", "Registered submissions") },
        ]} />
        {(search || filter !== "all" || extraFilters) && <Button variant="ghost" size="sm" onClick={clearFilters}>{t("清除筛选", "Clear filters")}</Button>}
        <DropdownMenu>
          <DropdownMenuTrigger disabled={loading || loadError || reviewBusy || !sessions.length} render={<Button size="sm" variant="outline" />}>
            <Download />{locale === "zh" ? "导出议题 CSV" : "Export proposals CSV"}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-56">
            <DropdownMenuItem onClick={() => exportProposals("all")}>{locale === "zh" ? "全部议题" : "All proposals"} ({sessions.length})</DropdownMenuItem>
            <DropdownMenuItem disabled={!filtered.length} onClick={() => exportProposals("filtered")}>{locale === "zh" ? "当前筛选结果" : "Current filtered results"} ({filtered.length})</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {isProposalDecision(filter) && !extraFilters && <Button size="sm" variant="outline"
          render={<Link href={`/admin/notifications?audience=${filter}&mode=result&query=${encodeURIComponent(search.trim())}`} />} nativeButton={false}>
          {locale === "zh" ? "通知 / 导出账号投稿" : "Notify or export account proposals"}
        </Button>}
        {isProposalDecision(filter) && guests.length > 0 && <Button size="sm" variant="outline" onClick={exportGuests}>
          <Download />{locale === "zh" ? "导出访客投稿邮箱" : "Export guest emails"}
        </Button>}
      </div>

      {!loading && !loadError && <p role="status" className="mb-3 text-sm text-muted-foreground">{t(`显示 ${filtered.length} / ${sessions.length} 个议题`, `Showing ${filtered.length} of ${sessions.length} proposals`)}</p>}
      {loading ? (
        <div className="space-y-4">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-24 w-full bg-zinc-800" />)}</div>
      ) : loadError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 py-12 text-muted-foreground"><p>{locale === "zh" ? "议题暂时无法加载" : "Proposals are temporarily unavailable"}</p><Button variant="outline" onClick={loadSessions}>{locale === "zh" ? "重试" : "Retry"}</Button></div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-20 text-muted-foreground"><p>{adminT.noSessions[locale]}</p></div>
      ) : (
        <div className="space-y-4">
          {filtered.map((session) => {
            const hasPendingChanges = session.publication_status === "published" && (Boolean(session.published_at && (session.updated_at ?? session.created_at) > session.published_at) || Boolean(session.primary_speaker && session.primary_speaker.id !== session.speaker_id))
            const details = session.proposal_details
            const isGuestSubmission = session.user_id === null && !!session.guest_email
            const speakerName = details?.full_name || session.profiles?.full_name
            const speakerLine = [speakerName, details?.company || session.profiles?.company, details?.position].filter(Boolean).join(" · ")
            const kind = topicTypes.find(type => type === session.type)
            const kindLabel = kind ? topicLabels[kind][locale === "zh" ? 0 : 1] : session.type
            return <Card key={session.id}>
              <CardContent className="p-5">
                <div className="flex flex-col items-start justify-between gap-4 lg:flex-row">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap mb-2">
                      {statusBadge(session.status, locale)}
                      <EvaluationScoreBadge score={session.evaluation_score} locale={locale} />
                      <PublicationBadge
                        unpublishedLabel={locale === "zh" ? "未发布" : "Not published"}
                        status={session.publication_status ?? "draft"}
                        publishedAt={session.published_at ?? null}
                        updatedAt={session.updated_at ?? session.created_at}
                        hasPendingChanges={hasPendingChanges}
                        locale={locale}
                      />
                      <Badge variant="outline">{session.duration} {locale === "zh" ? "分钟" : "min"} · {kindLabel}</Badge>
                      {session.co_speakers?.length ? <Badge variant="outline">{session.co_speakers.length} {locale === "zh" ? "位共同讲者" : "co-speaker(s)"}</Badge> : null}
                      {details && <Badge variant="outline">{details.language === "zh" ? "中文" : "English"}</Badge>}
                      {isGuestSubmission && <Badge variant="outline" className="border-amber-300 bg-amber-100 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">{locale === "zh" ? "访客投稿" : "Guest proposal"}</Badge>}
                    </div>
                    <h3 className="break-words font-medium text-lg mb-1">{session.title}</h3>
                    {session.title_zh && <p className="text-sm text-muted-foreground mb-2">{session.title_zh}</p>}
                    <p className="text-sm text-zinc-400 line-clamp-2 mb-2">{session.abstract}</p>
                    <p className="mb-2 text-xs text-muted-foreground">
                      {locale === "zh" ? "投稿日期：" : "Submitted: "}
                      <time dateTime={session.created_at}>
                        {new Date(session.created_at).toLocaleDateString(locale === "zh" ? "zh-CN" : "en-US", { timeZone: "Asia/Shanghai", dateStyle: "medium" })}
                      </time>
                    </p>
                    <p className="break-words text-xs text-muted-foreground">{speakerLine}</p>
                    {isGuestSubmission && <p className="break-words text-xs text-muted-foreground">
                      {locale === "zh" ? "未登录投稿的联系邮箱（未验证）：" : "Guest submission contact email (unverified): "}{session.guest_email}
                    </p>}
                    {session.user_id && session.account_email && <p className="break-words text-xs text-muted-foreground">
                      {locale === "zh" ? "联系邮箱：" : "Contact email: "}{session.account_email}
                    </p>}
                    {session.admin_feedback && (
                      <div className="mt-3 p-3 bg-zinc-800/50 rounded-lg border border-zinc-700">
                        <p className="text-xs text-muted-foreground mb-1">{adminT.adminFeedback[locale]}:</p>
                        <p className="text-sm text-zinc-300">{session.admin_feedback}</p>
                      </div>
                    )}
                  </div>

                  <div className="flex max-w-full flex-wrap items-center gap-2 lg:max-w-sm lg:shrink-0">
                    {session.status === "rejected" && <Button size="sm" variant="destructive" disabled={reviewBusy} onClick={() => setSessionToDelete(session)}><Trash2 className="size-4" />{t("删除", "Delete")}</Button>}
                    {(session.status === "approved" || session.status === "confirmed" || session.publication_status === "published") && <Button variant="outline" size="icon" disabled={session.publication_status !== "published"} onClick={() => copySessionUrl(session.id)} aria-label={t("复制公开议题链接", "Copy public session URL")} title={session.publication_status === "published" ? t("复制公开议题链接", "Copy public session URL") : t("发布议题后可复制公开链接", "Publish the session to enable its public link")}><Copy className="size-4" /></Button>}
                    {session.publication_status === "published" && <a href={sessionHref(session.id)} target="_blank" rel="noopener noreferrer" aria-label={t("打开公开议题页面", "Open public session page")} title={t("打开公开议题页面", "Open public session page")} className="rounded-md border p-2"><ExternalLink className="size-4" /></a>}
                    {!mock && (session.status === "approved" || session.status === "confirmed" || session.publication_status === "published") && <PublicationActions
                      id={session.id} locale={locale} kind="session" status={session.publication_status ?? "draft"}
                      publishDisabled={session.primary_speaker?.publication_status !== "published" || (session.status !== "approved" && session.status !== "confirmed")}
                      hasPendingChanges={hasPendingChanges}
                      onCompleted={loadSessions}
                    />}
                    {!mock && (session.status === "approved" || session.status === "confirmed") && session.primary_speaker?.publication_status !== "published" && <Link className="text-xs text-muted-foreground underline underline-offset-4" href="/admin/speakers">{locale === "zh" ? "在讲者页面发布主讲者后，即可发布议题。" : "Publish the primary speaker in Speakers to publish this session."}</Link>}
                    {session.status === "approved" && <Button size="sm" variant="outline" disabled={reviewBusy} onClick={() => updateStatus(session.id, "confirmed")}><CheckCircle className="size-4" />{locale === "zh" ? "确认讲者出席" : "Confirm speaker attendance"}</Button>}
                    {(session.status === "pending" || session.status === "waitlisted") && (
                      <>
                        <Button size="sm" variant="outline" disabled={reviewBusy} onClick={() => updateStatus(session.id, "approved")}>
                          <CheckCircle className="size-4" /> {locale === "zh" ? "录取" : "Accept"}
                        </Button>
                        {session.status === "pending" && <Button size="sm" variant="outline" disabled={reviewBusy} onClick={() => updateStatus(session.id,"waitlisted")}>
                          <Clock className="size-4" />{locale === "zh" ? "列为候补" : "Waitlist"}
                        </Button>}
                        <Dialog>
                          <DialogTrigger render={<Button size="sm" variant="outline" disabled={reviewBusy} />} onClick={() => setFeedback("")}>
                              <XCircle className="size-4" /> {locale === "zh" ? "不录取" : "Decline"}
                          </DialogTrigger>
                          <DialogContent>
                            <DialogHeader><DialogTitle>{locale === "zh" ? "不录取该提案" : "Decline proposal"}</DialogTitle></DialogHeader>
                            <div className="space-y-3">
                              <Label>{adminT.feedback[locale]} (optional)</Label>
                              <Textarea value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder={adminT.explainReject[locale]} rows={3} />
                              <Button variant="destructive" disabled={reviewBusy} onClick={() => updateStatus(session.id, "rejected", feedback)}>{locale === "zh" ? "确认不录取" : "Confirm decline"}</Button>
                            </div>
                          </DialogContent>
                        </Dialog>
                      </>
                    )}

                    <Dialog>
                      <DialogTrigger render={<Button size="sm" variant="outline" className="border-zinc-700 text-zinc-400 hover:text-white" />} onClick={() => setFeedback(session.admin_feedback || "")}>
                          <Eye className="h-4 w-4 mr-1" /> {adminT.detail[locale]}
                      </DialogTrigger>
                      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto sm:max-w-3xl">
                        <DialogHeader><DialogTitle className="break-words">{session.title}</DialogTitle></DialogHeader>
                        <div className="space-y-4">
                          <div><Label>{adminT.speaker[locale]}</Label><p className="break-words text-sm">{speakerLine}</p></div>
                          <div><Label>{details ? (locale === "zh" ? "议题简介" : "Abstract") : adminT.abstractEn[locale]}</Label><p className="whitespace-pre-wrap break-words text-sm">{session.abstract}</p></div>
                          {session.abstract_zh && <div><Label className="text-zinc-400">{adminT.abstractZh[locale]}</Label><p className="text-sm text-zinc-300">{session.abstract_zh}</p></div>}
                          <CoSpeakersDetails speakers={session.co_speakers} locale={locale} />
                          {details?.outline && <div><Label>{locale === "zh" ? "议题大纲" : "Outline"}</Label><p className="whitespace-pre-wrap break-words text-sm">{details.outline}</p></div>}
                          {details && <div><Label>{locale === "zh" ? "个人简介" : "Speaker bio"}</Label><p className="whitespace-pre-wrap break-words text-sm">{details.bio}</p></div>}
                          {details?.photo_url && session.user_id && ownedProposalPhoto(details.photo_url,session.user_id) && <a className="text-sm underline underline-offset-4" href={details.photo_url} target="_blank" rel="noopener noreferrer">{locale === "zh" ? "查看个人照片" : "View speaker photo"}</a>}
                          {details?.has_guest_photo && <a className="text-sm underline underline-offset-4" href={`/api/admin/proposals/${encodeURIComponent(session.id)}/photo`} target="_blank" rel="noopener noreferrer">{locale === "zh" ? "查看个人照片" : "View speaker photo"}</a>}
                          <div className="flex flex-wrap gap-2 items-center">
                            <Badge variant="outline">{session.duration} min</Badge>
                            <Badge variant="outline">{kindLabel}</Badge>
                            {statusBadge(session.status, locale)}
                          </div>
                          {session.status !== "pending" && <div className="flex flex-wrap items-center gap-2">
                            <Button size="sm" variant="outline" disabled={reviewBusy} onClick={() => updateStatus(session.id, "pending")}>
                              <Clock className="size-4" />{locale === "zh" ? "移至待审核" : "Move to pending review"}
                            </Button>
                            {session.publication_status === "published" && <p className="text-sm text-muted-foreground">{locale === "zh" ? "此操作也会下架议题的公开页面。" : "This also unpublishes the session’s public page."}</p>}
                          </div>}
                          {(session.status === "approved" || session.status === "confirmed" || session.status === "rejected") && (
                            <div className="flex flex-wrap items-center gap-2">
                              <Button size="sm" variant="outline" disabled={reviewBusy} onClick={() => updateStatus(session.id, session.status !== "rejected" ? "rejected" : "approved")}>
                                {session.status !== "rejected" ? (locale === "zh" ? "改为未录取" : "Move to declined") : (locale === "zh" ? "改为已录取" : "Move to accepted")}
                              </Button>
                              <Button size="sm" variant="outline" disabled={reviewBusy || session.publication_status === "published"} onClick={() => updateStatus(session.id, "waitlisted")}>
                                <Clock className="size-4" />{locale === "zh" ? "移至候补" : "Move to waitlist"}
                              </Button>
                              {session.publication_status === "published" && <p className="text-sm text-muted-foreground">{locale === "zh" ? "下架后可移至候补。" : "Unpublish before moving to the waitlist."}</p>}
                            </div>
                          )}
                          <div className="border-t border-zinc-800 pt-4">
                            <h4 className="text-sm font-medium text-zinc-300 mb-3">{adminT.sessionMaterials[locale]}</h4>
                            <div className="flex flex-wrap gap-3">
                              <label className="cursor-pointer">
                                <input type="file" accept=".pdf,.ppt,.pptx,.key" disabled={uploading} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadMedia(session.id, f, "slides") }} />
                                <span className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-zinc-700 text-sm text-zinc-300 hover:bg-zinc-800"><FileText className="h-4 w-4" /> {adminT.uploadPpt[locale]}</span>
                              </label>
                              <label className="cursor-pointer">
                                <input type="file" accept="video/*" disabled={uploading} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadMedia(session.id, f, "video") }} />
                                <span className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-zinc-700 text-sm text-zinc-300 hover:bg-zinc-800"><Video className="h-4 w-4" /> {adminT.uploadVideo[locale]}</span>
                              </label>
                            </div>
                            {session.slides_url && <a href={session.slides_url} target="_blank" className="block mt-2 text-sm text-emerald-400 hover:underline"><FileText className="h-3 w-3 inline mr-1" /> {adminT.viewSlides[locale]}</a>}
                            {session.video_url && <a href={session.video_url} target="_blank" className="block mt-1 text-sm text-emerald-400 hover:underline"><Video className="h-3 w-3 inline mr-1" /> {adminT.watchVideo[locale]}</a>}
                          </div>
                        </div>
                      </DialogContent>
                    </Dialog>
                  </div>
                </div>
              </CardContent>
            </Card>
          })}
        </div>
      )}
    </div>
  )
}

function SessionsRoute() {
  const params = useSearchParams()
  const proposal = params.get("proposal") || ""
  return <AdminSessionsPage key={proposal} initialProposal={proposal} />
}

export default function AdminSessionsRoute() {
  return <Suspense fallback={<Skeleton className="h-28 w-full" />}><SessionsRoute /></Suspense>
}
