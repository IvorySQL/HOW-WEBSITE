"use client"

import Link from "next/link"
import { DirectoryFilter } from "@/components/admin/directory-filter"
import { EvaluationScoreBadge } from "@/components/admin/evaluation-score"
import { matchesSpeaker } from "@/lib/admin/directory-filters"
import { Badge } from "@/components/ui/badge"
import { cfp } from "@/lib/i18n/translations"
import { loadAdminSpeakers, type AdminSpeaker } from "@/lib/admin/speakers"
import { useLocale } from "@/lib/i18n/provider"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Pencil, Plus, UserRound } from "lucide-react"
import { toast } from "sonner"
import { PublicationActions } from "@/components/admin/publication-actions"
import { PublicationBadge } from "@/components/admin/publication-badge"
import { MediaUploadContext, SiteMediaField } from "@/components/admin/site-media-field"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { mockProducers } from "@/lib/mock-data"
import { createClient } from "@/lib/supabase/client"
import { isMockMode } from "@/lib/utils"

type SpeakerFormState = {
  name: string
  name_zh: string
  company: string
  company_zh: string
  title: string
  title_zh: string
  bio: string
  bio_zh: string
  avatar_url: string
  profile_id: string
  sort_order: string
}

const emptyForm: SpeakerFormState = {
  name: "",
  name_zh: "",
  company: "",
  company_zh: "",
  title: "",
  title_zh: "",
  bio: "",
  bio_zh: "",
  avatar_url: "",
  profile_id: "",
  sort_order: "0",
}


function getMockSpeakers(): AdminSpeaker[] {
  const now = new Date().toISOString()
  return Object.values(mockProducers).map((speaker, index) => ({
    id: `mock-speaker-${index + 1}`,
    profile_id: null,
    name: speaker.name,
    name_zh: speaker.name_zh,
    company: null,
    company_zh: null,
    title: speaker.title,
    title_zh: speaker.title_zh,
    bio: speaker.bio,
    bio_zh: speaker.bio_zh,
    avatar_url: speaker.photo_url,
    sort_order: index,
    publication_status: "published",
    published_at: now,
    published_by: null,
    created_at: now,
    updated_at: now,
  }))
}

function toForm(speaker: AdminSpeaker): SpeakerFormState {
  return {
    name: speaker.name,
    name_zh: speaker.name_zh ?? "",
    company: speaker.company ?? "",
    company_zh: speaker.company_zh ?? "",
    title: speaker.title ?? "",
    title_zh: speaker.title_zh ?? "",
    bio: speaker.bio ?? "",
    bio_zh: speaker.bio_zh ?? "",
    avatar_url: speaker.avatar_url ?? "",
    profile_id: speaker.profile_id ?? "",
    sort_order: String(speaker.sort_order),
  }
}

async function fetchSpeakerRows() {
  const supabase = createClient()
  return loadAdminSpeakers(supabase)
}

export default function AdminSpeakersPage() {
  const locale = useLocale()
  const mockMode = isMockMode()
  const [speakers, setSpeakers] = useState<AdminSpeaker[]>(() => mockMode ? getMockSpeakers() : [])
  const [search, setSearch] = useState("")
  const [roleFilter, setRoleFilter] = useState("all")
  const [accountFilter, setAccountFilter] = useState("all")
  const [publicationFilter, setPublicationFilter] = useState("all")
  const t = (zh: string, en: string) => locale === "zh" ? zh : en
  function clearFilters() {
    setSearch(""); setRoleFilter("all"); setAccountFilter("all"); setPublicationFilter("all")
  }
  const [loadError, setLoadError] = useState(false)
  const [loading, setLoading] = useState(!mockMode)
  const [saving, setSaving] = useState(false)
  const [uploads, setUploads] = useState(0)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<AdminSpeaker | null>(null)
  const [form, setForm] = useState<SpeakerFormState>(emptyForm)
  const reportUpload = useCallback((active: boolean) => setUploads(count => Math.max(0, count + (active ? 1 : -1))), [])
  const busy = saving || uploads > 0

  const sortedSpeakers = useMemo(
    () => speakers.filter(speaker => matchesSpeaker(speaker, { search, role: roleFilter, account: accountFilter, publication: publicationFilter })).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name)),
    [speakers, search, roleFilter, accountFilter, publicationFilter]
  )

  const loadSpeakers = useCallback(async () => {
    if (mockMode) return

    try {
      setSpeakers(await fetchSpeakerRows())
      setLoadError(false)
    } catch {
      setLoadError(true)
      toast.error(locale === "zh" ? "讲者数据加载失败" : "Unable to load speakers")
    } finally {
      setLoading(false)
    }
  }, [locale, mockMode])

  useEffect(() => {
    if (mockMode) return
    let cancelled = false

    fetchSpeakerRows()
      .then((rows) => {
        if (!cancelled) { setSpeakers(rows); setLoadError(false) }
      })
      .catch(() => {
        if (!cancelled) { setLoadError(true); toast.error(locale === "zh" ? "讲者数据加载失败" : "Unable to load speakers") }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [locale, mockMode])

  function openEditor(speaker?: AdminSpeaker) {
    setEditing(speaker ?? null)
    setForm(speaker ? toForm(speaker) : emptyForm)
    setOpen(true)
  }

  function setField<K extends keyof SpeakerFormState>(key: K, value: SpeakerFormState[K]) {
    setForm((current) => ({ ...current, [key]: value }))
  }

  async function saveSpeaker(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setSaving(true)
    const now = new Date().toISOString()
    const payload = {
      source: "manual" as const,
      name: form.name.trim(),
      name_zh: form.name_zh.trim() || null,
      company: form.company.trim() || null,
      company_zh: form.company_zh.trim() || null,
      title: form.title.trim() || null,
      title_zh: form.title_zh.trim() || null,
      bio: form.bio.trim() || null,
      bio_zh: form.bio_zh.trim() || null,
      avatar_url: form.avatar_url.trim() || null,
      profile_id: form.profile_id.trim() || null,
      sort_order: Number.parseInt(form.sort_order, 10) || 0,
    }

    try {
      if (mockMode) {
        if (editing) {
          setSpeakers((current) => current.map((speaker) => speaker.id === editing.id
            ? { ...speaker, ...payload, updated_at: now }
            : speaker))
        } else {
          setSpeakers((current) => [...current, {
            ...payload,
            id: `mock-speaker-${Date.now()}`,
            publication_status: "draft",
            published_at: null,
            published_by: null,
            created_at: now,
            updated_at: now,
          }])
        }
      } else {
        const supabase = createClient()
        const query = editing
          ? supabase.from("speakers").update(payload).eq("id", editing.id).select("*").single()
          : supabase.from("speakers").insert(payload).select("*").single()
        const { error } = await query
        if (error) throw error
        await loadSpeakers()
      }

      toast.success(locale === "zh" ? "讲者资料已保存" : "Speaker saved")
      setOpen(false)
    } catch {
      toast.error(locale === "zh" ? "保存失败，请检查账户关联和输入内容" : "Unable to save. Check the account link and fields.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{locale === "zh" ? "讲者管理" : "Speakers"}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {locale === "zh" ? "CFP 主讲者和共同讲者会自动加入，发布后才会显示在官网。也可手动添加讲者。" : "CFP speakers and co-speakers are added automatically. Publish them to show them on the website, or add speakers manually."}
          </p>
        </div>
        <Button onClick={() => openEditor()}><Plus />{locale === "zh" ? "添加讲者" : "Add speaker"}</Button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Input type="search" aria-label={t("搜索讲者", "Search speakers")} placeholder={t("搜索姓名、邮箱或单位", "Search name, email or company")} value={search} onChange={event => setSearch(event.target.value)} className="w-full sm:max-w-xs" />
        <DirectoryFilter label={t("讲者角色", "Speaker role")} value={roleFilter} onChange={setRoleFilter} options={[
          { value: "all", label: t("所有讲者角色", "All speaker roles") }, { value: "primary", label: t("主讲者", "Primary speaker") }, { value: "co", label: t("共同讲者", "Co-speaker") },
        ]} />
        <DirectoryFilter label={t("账户类型", "Account type")} value={accountFilter} onChange={setAccountFilter} options={[
          { value: "all", label: t("所有账户类型", "All account types") }, { value: "guest", label: t("访客讲者", "Guest speaker") }, { value: "registered", label: t("注册讲者", "Registered speaker") },
        ]} />
        <DirectoryFilter label={t("发布状态", "Publication status")} value={publicationFilter} onChange={setPublicationFilter} options={[
          { value: "all", label: t("所有发布状态", "All publication states") }, { value: "published", label: t("已发布", "Published") }, { value: "draft", label: t("未发布", "Not published") },
        ]} />
        {(search || roleFilter !== "all" || accountFilter !== "all" || publicationFilter !== "all") && <Button variant="ghost" size="sm" onClick={clearFilters}>{t("清除筛选", "Clear filters")}</Button>}
      </div>
      {!loading && !loadError && <p role="status" className="text-sm text-muted-foreground">
        {t(`显示 ${sortedSpeakers.length} / ${speakers.length} 位讲者`, `Showing ${sortedSpeakers.length} of ${speakers.length} speakers`)}
        {publicationFilter !== "all" && ` · ${t("发布筛选包含已归组的讲者记录。", "Publication filters include grouped speaker records.")}`}
      </p>}
      {loading ? (
        <div className="space-y-3">{[1, 2, 3].map((item) => <Skeleton key={item} className="h-28 w-full" />)}</div>
      ) : loadError ? (
        <div role="alert" className="space-y-3"><p>{locale === "zh" ? "讲者及关联议题加载失败。" : "Could not load speakers and their sessions."}</p><Button variant="outline" onClick={loadSpeakers}>{locale === "zh" ? "重试" : "Retry"}</Button></div>
      ) : sortedSpeakers.length === 0 ? (
        <div className="border-y py-16 text-center text-muted-foreground">
          <UserRound className="mx-auto mb-3 size-8" />
          <p>{speakers.length ? t("没有符合筛选条件的讲者", "No speakers match your filters") : t("还没有讲者", "No speakers yet")}</p>
        </div>
      ) : (
        <div className="grid gap-3">
          {sortedSpeakers.map((speaker) => {
            const links = speaker.sessions ?? []
            const primary = links.some(link => link.role === "primary")
            const coSpeaker = links.some(link => link.role === "co")
            const guest = !speaker.registered && links.some(link => link.guest)
            const hasPendingChanges = speaker.publication_status === "published" &&
              speaker.published_at !== null && speaker.updated_at > speaker.published_at
            return (
              <Card key={speaker.id} className="rounded-lg">
                <CardContent className="flex flex-col gap-4 p-4 lg:flex-row lg:items-center">
                  <Avatar className="size-14" size="lg">
                    {speaker.avatar_url && <AvatarImage src={speaker.avatar_url} alt={speaker.name} />}
                    <AvatarFallback>{speaker.name.slice(0, 1).toUpperCase()}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-semibold">{locale === "zh" && speaker.name_zh ? speaker.name_zh : speaker.name}</h2>
                      <PublicationBadge
                        unpublishedLabel={locale === "zh" ? "未发布" : "Not published"}
                        status={speaker.publication_status}
                        publishedAt={speaker.published_at}
                        updatedAt={speaker.updated_at}
                        locale={locale}
                      />
                      {primary && <Badge className="bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200">{locale === "zh" ? "主讲者" : "Primary speaker"}</Badge>}
                      {coSpeaker && <Badge className="bg-purple-100 text-purple-900 dark:bg-purple-950 dark:text-purple-200">{locale === "zh" ? "共同讲者" : "Co-speaker"}</Badge>}
                      {guest && <Badge className="bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200">{locale === "zh" ? "访客讲者" : "Guest speaker"}</Badge>}
                      {speaker.registered && <Badge className="bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200">{locale === "zh" ? "注册讲者（邮箱已验证）" : "Registered speaker (verified email)"}</Badge>}
                      {speaker.source !== "cfp" && <Badge variant="outline">{locale === "zh" ? "管理员维护" : "Manually managed"}</Badge>}
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {[locale === "zh" ? speaker.title_zh || speaker.title : speaker.title, locale === "zh" ? speaker.company_zh || speaker.company : speaker.company]
                        .filter(Boolean).join(" · ") || (locale === "zh" ? "职位和单位待补充" : "Role and company not set")}
                    </p>
                    {links.length > 0 && <ul className="mt-3 space-y-2 text-sm">
                      {links.map((link, index) => <li key={`${link.id}:${link.role}:${index}`} className="rounded border p-2">
                        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                          <Link className="min-w-0 font-medium underline underline-offset-4 break-words" href={`/admin/sessions?proposal=${encodeURIComponent(link.id)}`}>{link.title}</Link>
                          <EvaluationScoreBadge score={link.evaluation_score} locale={locale} />
                        </div>
                        <p className="text-xs text-muted-foreground">{link.role === "primary" ? (locale === "zh" ? "主讲者" : "Primary speaker") : (locale === "zh" ? "共同讲者" : "Co-speaker")} · {cfp[link.status][locale]}{link.guest ? (locale === "zh" ? " · 访客投稿" : " · Guest submission") : ""}</p>
                        {link.email && <p className="text-xs text-muted-foreground break-all">{link.email}</p>}
                      </li>)}
                    </ul>}
                    {!links.length && <p className="mt-2 text-xs text-muted-foreground">{locale === "zh" ? "暂无关联议题" : "No associated sessions"}</p>}
                    <p className="mt-1 text-xs text-muted-foreground">{locale === "zh" ? "排序" : "Order"}: {speaker.sort_order}</p>
                    {!!speaker.otherRecords?.length && <details className="mt-3 text-sm">
                      <summary className="cursor-pointer text-muted-foreground">{locale === "zh" ? "其他讲者记录" : "Other speaker records"} ({speaker.otherRecords.length})</summary>
                      <p className="my-2 text-xs text-muted-foreground">{locale === "zh" ? "已按验证邮箱归为同一讲者。现有资料和官网发布状态保持不变，可在此管理。" : "Grouped by verified email. Existing profiles and website publication are preserved and can be managed here."}</p>
                      {speaker.otherRecords.map(record => <div key={record.id} className="mt-2 flex flex-wrap items-center gap-2 rounded border p-2">
                        <span>{record.name}</span>
                        <PublicationBadge status={record.publication_status} publishedAt={record.published_at} updatedAt={record.updated_at} locale={locale} unpublishedLabel={locale === "zh" ? "未发布" : "Not published"} />
                        <Button variant="outline" size="sm" onClick={() => openEditor(record)}><Pencil />{locale === "zh" ? "编辑" : "Edit"}</Button>
                        {!mockMode && <PublicationActions id={record.id} kind="speaker" locale={locale} status={record.publication_status}
                          hasPendingChanges={record.publication_status === "published" && record.published_at !== null && record.updated_at > record.published_at}
                          onCompleted={loadSpeakers} />}
                      </div>)}
                    </details>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => openEditor(speaker)}><Pencil />{locale === "zh" ? "编辑" : "Edit"}</Button>
                    {!mockMode && (
                      <PublicationActions
                        id={speaker.id}
                        kind="speaker"
                        locale={locale}
                        status={speaker.publication_status}
                        hasPendingChanges={hasPendingChanges}
                        onCompleted={loadSpeakers}
                      />
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      <Dialog open={open} onOpenChange={next => { if (uploads === 0) setOpen(next) }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing ? (locale === "zh" ? "编辑讲者" : "Edit speaker") : (locale === "zh" ? "添加讲者" : "Add speaker")}</DialogTitle>
            <DialogDescription>{locale === "zh" ? "英文名称为必填，其余双语字段可按已有信息补充。" : "English name is required; add bilingual details as available."}</DialogDescription>
          </DialogHeader>
          <MediaUploadContext.Provider value={reportUpload}>
          <form onSubmit={saveSpeaker}>
            <fieldset className="min-w-0 space-y-4" disabled={busy}>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2"><Label htmlFor="speaker-name">Name</Label><Input id="speaker-name" value={form.name} onChange={(e) => setField("name", e.target.value)} required /></div>
              <div className="space-y-2"><Label htmlFor="speaker-name-zh">姓名</Label><Input id="speaker-name-zh" value={form.name_zh} onChange={(e) => setField("name_zh", e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="speaker-company">Company</Label><Input id="speaker-company" value={form.company} onChange={(e) => setField("company", e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="speaker-company-zh">单位（中文）</Label><Input id="speaker-company-zh" value={form.company_zh} onChange={(e) => setField("company_zh", e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="speaker-title">Title</Label><Input id="speaker-title" value={form.title} onChange={(e) => setField("title", e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="speaker-title-zh">职位（中文）</Label><Input id="speaker-title-zh" value={form.title_zh} onChange={(e) => setField("title_zh", e.target.value)} /></div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2"><Label htmlFor="speaker-bio">Bio</Label><Textarea id="speaker-bio" value={form.bio} onChange={(e) => setField("bio", e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="speaker-bio-zh">简介（中文）</Label><Textarea id="speaker-bio-zh" value={form.bio_zh} onChange={(e) => setField("bio_zh", e.target.value)} /></div>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-0 flex-1 basis-56">
                <SiteMediaField label={locale === "zh" ? "讲者头像（可选）" : "Speaker photo (optional)"} path="speakers.avatar_url" kind="image" type="url"
                  locale={locale} value={form.avatar_url.startsWith("data:image/jpeg;base64,") ? "" : form.avatar_url} onChange={url => setField("avatar_url", url)} disabled={busy} />
              </div>
              {form.avatar_url.startsWith("data:image/jpeg;base64,") && <div className="text-sm"><p>{locale === "zh" ? "已附上投稿照片，可上传替换。" : "Submitted photo attached. Upload to replace it."}</p><Button type="button" variant="ghost" size="sm" onClick={() => setField("avatar_url", "")}>{locale === "zh" ? "移除照片" : "Remove photo"}</Button></div>}
              {form.avatar_url && <Avatar size="lg">
                <AvatarImage src={form.avatar_url} alt={locale === "zh" ? "讲者头像预览" : "Speaker photo preview"} />
                <AvatarFallback><UserRound className="size-4" aria-hidden="true" /></AvatarFallback>
              </Avatar>}
            </div>
            <div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
              <div className="space-y-2"><Label htmlFor="speaker-profile">{locale === "zh" ? "关联账户 ID（可选）" : "Linked profile ID (optional)"}</Label><Input id="speaker-profile" value={form.profile_id} onChange={(e) => setField("profile_id", e.target.value)} placeholder="UUID" /></div>
              <div className="space-y-2"><Label htmlFor="speaker-order">{locale === "zh" ? "排序" : "Sort order"}</Label><Input id="speaker-order" type="number" value={form.sort_order} onChange={(e) => setField("sort_order", e.target.value)} /></div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>{locale === "zh" ? "取消" : "Cancel"}</Button>
              <Button type="submit" disabled={busy}>{saving ? (locale === "zh" ? "保存中" : "Saving") : (locale === "zh" ? "保存" : "Save")}</Button>
            </DialogFooter>
            </fieldset>
          </form>
          </MediaUploadContext.Provider>
        </DialogContent>
      </Dialog>
    </div>
  )
}
