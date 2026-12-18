"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { Eye, Mail, RefreshCw, Send } from "lucide-react"
import { toast } from "sonner"
import { useLocale } from "@/lib/i18n/provider"
import { createClient } from "@/lib/supabase/client"
import { watchAuthUser } from "@/lib/auth/watch-auth-user"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { emailAudiences, emailAudienceLabels, emailTemplate } from "@/lib/email-notifications/shared"
import type { EmailAudience, EmailDraft, EmailFilter, EmailHistory, EmailPreview, EmailRecipient } from "@/lib/email-notifications/shared"

const endpoint = "/api/admin/email-notifications"
const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
async function api<T>(url: string, data?: unknown): Promise<T> {
  const response = await fetch(url, data ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : { cache: "no-store" })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || "EMAIL_REQUEST_FAILED")
  return result as T
}
function errorText(error: unknown, zh: boolean) {
  const code = error instanceof Error ? error.message : ""
  const messages: Record<string, [string, string]> = {
    EMAIL_FORBIDDEN: ["管理员登录状态已失效或权限不足，请重新登录管理员账号后重试。", "Your admin session expired or you do not have admin access. Sign in with an administrator account and try again."],
    EMAIL_ORIGIN_FORBIDDEN: ["请求来源验证失败。请从本站重新打开通知页面；如仍失败，请检查部署的公开网址与代理配置。", "The request origin could not be verified. Reopen notifications on this site. If this continues, check the deployment’s public URL and proxy configuration."],
    EMAIL_NOT_CONFIGURED: ["邮件服务尚未配置。请设置 RESEND_API_KEY 和 RESEND_FROM_EMAIL。", "Email is not configured. Set RESEND_API_KEY and RESEND_FROM_EMAIL."],
    EMAIL_PREVIEW_CHANGED: ["收件人或议题信息已变化，请刷新名单并重新预览。", "Recipient or session details changed. Refresh the list and preview again."],
    EMAIL_RECIPIENTS_CHANGED: ["所选收件人已变化或缺少邮箱，请刷新名单。", "Selected recipients changed or have no valid email. Refresh the list."],
    EMAIL_UNKNOWN_PLACEHOLDER: ["存在不支持的占位符，请仅使用 {title}、{name}、{email} 和 {profile}。", "Unknown placeholder. Use {title}, {name}, {email}, and {profile}."],
    EMAIL_BUSY: ["该邮件正在发送。请稍后刷新记录；如发送中断，可在两分钟后重试。", "This send is in progress. Refresh history shortly; an interrupted send can be retried after two minutes."],
    EMAIL_RETRY_EXPIRED: ["安全重试期限已过。请先在 Resend 核查发送结果。", "The safe retry window has expired. Check the results in Resend before creating a new send."],
    EMAIL_RATE_LIMITED: ["Resend 限制了发送速率。请稍后从发送记录中重试。", "Resend rate-limited this send. Retry from send history shortly."],
    EMAIL_PROVIDER_ERROR: ["Resend 未接受此请求。请检查发件地址、API 密钥和配额，再从发送记录重试。", "Resend did not accept the request. Check the sender, API key, and quota, then retry from history."],
    EMAIL_DELIVERY_UNCONFIRMED: ["发送结果尚未确认。请刷新记录并重试原发送任务，避免创建重复邮件。", "The send result is not confirmed. Refresh history and retry the original send instead of creating a duplicate."],
  }
  return messages[code]?.[zh ? 0 : 1] || (zh ? "操作失败，请重试。" : "The request failed. Please try again.")
}

type Prepared = { draft: EmailDraft; preview: EmailPreview; requestId: string }
export function EmailNotifications() {
  const zh = useLocale() === "zh", l = zh ? 0 : 1
  const t = (cn: string, en: string) => zh ? cn : en
  const params = useSearchParams()
  const initialAudience = emailAudiences.includes(params.get("audience") as EmailAudience) ? params.get("audience") as EmailAudience : "all"
  const [filter, setFilter] = useState<EmailFilter>({ audience: initialAudience, query: params.get("query")?.slice(0, 200) || "" })
  const [rows, setRows] = useState<EmailRecipient[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [subject, setSubject] = useState(() => emailTemplate(initialAudience, zh).subject)
  const [body, setBody] = useState(() => emailTemplate(initialAudience, zh).body)
  const [configured, setConfigured] = useState(true)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [error, setError] = useState("")
  const [history, setHistory] = useState<EmailHistory[]>([])
  const [historyError, setHistoryError] = useState("")
  const [historyTime, setHistoryTime] = useState(0)
  const [busy, setBusy] = useState(false)
  const [prepared, setPrepared] = useState<Prepared | null>(null)
  const [previewIndex, setPreviewIndex] = useState(0)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [confirmation, setConfirmation] = useState(false)
  const [retryJob, setRetryJob] = useState<EmailHistory | null>(null)
  const [historyJob, setHistoryJob] = useState<EmailHistory | null>(null)
  const [reload, setReload] = useState(0)
  const [changed, setChanged] = useState(false)
  const pending = useRef(false)
  const epoch = useRef(0)

  useEffect(() => {
    let owner: string | null | undefined
    return watchAuthUser(createClient().auth, user => {
      const next = user?.id ?? null
      if (owner !== undefined && owner !== next) {
        epoch.current++
        setChanged(true); setRows([]); setHistory([]); setPrepared(null); setRetryJob(null); setHistoryJob(null)
      }
      owner = next
    })
  }, [])

  useEffect(() => {
    let active = true
    const generation = epoch.current
    const timer = setTimeout(() => {
      void api<{ rows: EmailRecipient[]; configured: boolean }>(`${endpoint}?${new URLSearchParams(filter)}`)
        .then(result => { if (active && epoch.current === generation) { setRows(result.rows); setConfigured(result.configured); setLoadError("") } })
        .catch(cause => { if (active && epoch.current === generation) setLoadError(errorText(cause, zh)) })
        .finally(() => { if (active && epoch.current === generation) setLoading(false) })
    }, 200)
    return () => { active = false; clearTimeout(timer) }
  }, [filter, reload, zh])

  const refreshHistory = useCallback(async () => {
    const generation = epoch.current
    try {
      const result = await api<{ rows: EmailHistory[] }>(`${endpoint}?view=history`)
      if (epoch.current === generation) { setHistory(result.rows); setHistoryTime(Date.now()); setHistoryError("") }
    } catch (cause) { if (epoch.current === generation) setHistoryError(errorText(cause, zh)) }
  }, [zh])
  useEffect(() => { const timer = setTimeout(() => void refreshHistory(), 0); return () => clearTimeout(timer) }, [refreshHistory])

  function invalidate() { setPrepared(null); setError(""); setConfirmation(false) }
  function updateFilter(next: EmailFilter) {
    setFilter(next); setRows([]); setSelected([]); setLoading(true); invalidate()
    if (next.audience !== filter.audience) {
      const template = emailTemplate(next.audience, zh)
      setSubject(template.subject); setBody(template.body)
    }
  }
  async function run(work: (generation: number) => Promise<void>) {
    if (pending.current || changed) return
    pending.current = true; setBusy(true); setError("")
    const generation = epoch.current
    try { await work(generation) }
    catch (cause) { if (generation === epoch.current) setError(errorText(cause, zh)) }
    finally { pending.current = false; setBusy(false) }
  }
  function preview() {
    void run(async generation => {
      const draft: EmailDraft = { filter, ids: selected, subject: subject.trim(), body: body.trim() }
      const result = await api<EmailPreview>(endpoint, { action: "preview", draft })
      if (generation !== epoch.current) return
      setPrepared({ draft, preview: result, requestId: prepared?.preview.token === result.token ? prepared.requestId : crypto.randomUUID() })
      setPreviewIndex(0); setPreviewOpen(true)
    })
  }
  function send() {
    void run(async generation => {
      try {
        const result = await api<{ count: number }>(endpoint, retryJob ? { action: "retry", requestId: retryJob.id }
          : { action: "send", draft: prepared!.draft, token: prepared!.preview.token, requestId: prepared!.requestId })
        if (generation !== epoch.current) return
        toast.success(t(`Resend 已接受 ${result.count} 封邮件`, `${result.count} emails accepted by Resend`))
        setPrepared(null); setSelected([]); setRetryJob(null); setConfirmation(false)
      } finally { if (generation === epoch.current) await refreshHistory() }
    })
  }
  if (changed) return <p role="alert">{t("登录账号已变化，请重新打开通知管理。", "Your account changed. Reopen the notification workspace.")}</p>
  const selectable = rows.filter(row => row.email)
  const selectedSet = new Set(selected)
  const groups = new Map<string, EmailRecipient[]>()
  for (const row of rows) groups.set(row.sessionId, [...(groups.get(row.sessionId) ?? []), row])
  const previewRow = prepared?.preview.rows[previewIndex]
  const confirmedRows = retryJob?.payload.rows ?? prepared?.preview.rows ?? []
  const canCompose = selected.length > 0 && selected.length <= 1000 && !!subject.trim() && !!body.trim() && !loading && !loadError && configured

  return <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
    <div className="contents xl:block xl:min-w-0 xl:space-y-6">
      <header className="space-y-2"><h1 className="flex items-center gap-2 text-2xl font-bold"><Mail className="size-6" />{t("邮件通知", "Email notifications")}</h1>
        <p className="text-sm text-muted-foreground">{t("按议题选择主讲者、共同讲者和访客讲者。每个勾选项将收到一封个性化邮件。", "Choose primary, co-speaker, and guest recipients by session. Each selected entry receives its own personalized email.")}</p></header>
      {!configured && <p role="alert" className="rounded-lg border p-4 text-sm">{errorText(new Error("EMAIL_NOT_CONFIGURED"), zh)}</p>}
      <section className="space-y-4 rounded-xl border p-4 sm:p-6" aria-labelledby="email-recipients">
        <h2 id="email-recipients" className="text-lg font-semibold">{t("1. 选择收件人", "1. Choose recipients")}</h2>
        <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2"><Label htmlFor="email-audience">{t("议题状态", "Session status")}</Label><select id="email-audience" className={selectClass} value={filter.audience} onChange={e => updateFilter({ ...filter, audience: e.target.value as EmailAudience })}>{emailAudiences.map(a => <option key={a} value={a}>{emailAudienceLabels[a][l]}</option>)}</select></div>
          <div className="space-y-2"><Label htmlFor="email-search">{t("姓名、邮箱或议题", "Name, email, or session")}</Label><Input id="email-search" type="search" maxLength={200} value={filter.query} onChange={e => updateFilter({ ...filter, query: e.target.value })} /></div>
        </fieldset>
      </section>

      <section className="order-2 space-y-4 rounded-xl border p-4 sm:p-6 xl:order-none" aria-labelledby="email-message">
        <div className="flex flex-wrap justify-between gap-2"><h2 id="email-message" className="text-lg font-semibold">{t("2. 编写并预览邮件", "2. Compose and preview")}</h2><Button size="sm" variant="outline" disabled={busy} onClick={() => { const template = emailTemplate(filter.audience, zh); setSubject(template.subject); setBody(template.body); invalidate() }}>{t("使用当前状态模板", "Use status template")}</Button></div>
        <p className="text-sm text-muted-foreground">{t("切换状态时会加载对应模板，您可以继续编辑。", "Changing the status loads its template. You can edit the message before sending.")}</p>
        <fieldset disabled={busy} className="space-y-4">
          <div className="space-y-2"><Label htmlFor="email-subject">{t("邮件主题", "Subject")}</Label><Input id="email-subject" maxLength={160} value={subject} onChange={e => { setSubject(e.target.value); invalidate() }} /></div>
          <div className="space-y-2"><Label htmlFor="email-body">{t("邮件正文", "Message")}</Label><Textarea id="email-body" rows={12} maxLength={5000} value={body} onChange={e => { setBody(e.target.value); invalidate() }} /></div>
          <p className="text-xs text-muted-foreground">{t("占位符：{title} 议题标题 · {email} 收件邮箱 · {name} 讲者姓名 · {profile} 个人中心链接（需登录）", "Placeholders: {title} session title · {email} recipient email · {name} speaker name · {profile} profile URL (sign-in required)")}</p>
          <div className="flex flex-wrap gap-3"><Button variant="outline" disabled={!canCompose || busy} onClick={preview}><Eye className="size-4" />{t("预览实际邮件", "Preview personalized emails")}</Button><Button disabled={!prepared || busy || !canCompose} onClick={() => { setRetryJob(null); setConfirmation(true); setError("") }}><Send className="size-4" />{t("发送邮件", "Send emails")}</Button></div>
        </fieldset>
        {error && !confirmation && !previewOpen && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </section>

      <section className="order-3 space-y-4 xl:order-none" aria-labelledby="email-history"><div className="flex items-center justify-between gap-3"><h2 id="email-history" className="text-lg font-semibold">{t("发送记录", "Send history")}</h2><Button size="sm" variant="outline" disabled={busy} onClick={() => void refreshHistory()}><RefreshCw className="size-4" />{t("刷新记录", "Refresh history")}</Button></div>
        <p className="text-xs text-muted-foreground">{t("“已发送”表示 Resend 已接受邮件，不表示已送达收件箱。显示最近 50 次发送。", '“Sent” means Resend accepted the emails, not confirmed inbox delivery. Showing the latest 50 sends.')}</p>
        {historyError ? <p role="alert">{historyError}</p> : !history.length ? <p className="text-sm text-muted-foreground">{t("暂无发送记录。", "No emails sent yet.")}</p> : <ol className="divide-y rounded-lg border">{history.map(job => <li key={job.id} className="space-y-2 p-4 text-sm">
          <div className="flex flex-wrap justify-between gap-2"><span className="font-medium break-words">{job.payload.subject}</span><time dateTime={job.created_at}>{new Date(job.created_at).toLocaleString(zh ? "zh-CN" : "en-GB")}</time></div>
          <p>{emailAudienceLabels[job.payload.filter.audience][l]} · {job.status === "sent" ? t("已发送", "Sent") : job.status === "sending" ? t("发送中 / 待确认", "Sending / awaiting confirmation") : t("需要重试", "Needs retry")} · {job.provider_ids.length} / {job.payload.rows.length}</p>
          {job.error && <p className="text-muted-foreground">{errorText(new Error(job.error), zh)}</p>}
          <div className="flex gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={() => setHistoryJob(job)}>{t("查看邮件", "View messages")}</Button>{job.status !== "sent" && <Button size="sm" variant="outline" disabled={busy || historyTime - Date.parse(job.created_at) >= 23 * 60 * 60 * 1000} onClick={() => { setRetryJob(job); setConfirmation(true); setError("") }}>{t("重试原发送", "Retry original send")}</Button>}</div>
        </li>)}</ol>}
      </section>
    </div>
    <aside aria-labelledby="email-results" className="order-1 min-w-0 rounded-xl border bg-card xl:order-none xl:sticky xl:top-24 xl:col-start-2 xl:row-start-1 xl:h-[calc(100dvh-11rem)] xl:min-h-96 xl:self-start flex flex-col overflow-hidden">
      <div className="shrink-0 space-y-4 border-b p-4">
        <h2 id="email-results" className="text-lg font-semibold">{t("收件人", "Recipients")}</h2>
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" disabled={busy || loading || !selectable.length || selectable.length > 1000} checked={selectable.length > 0 && selected.length === selectable.length} onChange={e => { setSelected(e.target.checked ? selectable.map(row => row.id) : []); invalidate() }} />{t("全选匹配项", "Select all matches")}</label>
        <span role="status">{t(`已选择 ${selected.length} / ${rows.length} 项`, `${selected.length} of ${rows.length} entries selected`)}</span>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => { setLoading(true); setSelected([]); invalidate(); setReload(n => n + 1) }}><RefreshCw className="size-4" />{t("刷新", "Refresh")}</Button>
      </div>
      <p className="text-xs text-muted-foreground">{t("同一讲者的不同议题会分别显示和发送。每次最多选择 1,000 项。", "A speaker with multiple sessions appears and receives email separately for each session. Select up to 1,000 entries per send.")}</p>
      </div>
      <div className="min-h-0 max-h-[32rem] flex-1 overflow-y-auto overscroll-contain xl:max-h-none" aria-busy={loading}>
      {loading ? <p className="p-4 text-sm" role="status">{t("正在加载收件人…", "Loading recipients…")}</p> : loadError ? <p className="p-4 text-sm" role="alert">{loadError}</p> : !rows.length ? <p className="p-4 text-sm text-muted-foreground">{t("没有符合条件的讲者。", "No matching speakers.")}</p> : <div className="divide-y">
        {[...groups.entries()].map(([id, recipients]) => <div key={id} className="p-4">
          <h3 className="font-medium break-words">{recipients[0].title}</h3><p className="mb-2 text-xs text-muted-foreground">{emailAudienceLabels[recipients[0].status][l]}</p>
          {recipients.map(row => <label key={row.id} className="flex cursor-pointer items-start gap-3 rounded-md py-3 text-sm hover:bg-muted/50 has-[:disabled]:cursor-default">
            <input className="mt-1 size-4 shrink-0" type="checkbox" disabled={busy || !row.email || (!selectedSet.has(row.id) && selected.length >= 1000)} checked={selectedSet.has(row.id)} onChange={e => { setSelected(ids => e.target.checked ? [...ids, row.id] : ids.filter(id => id !== row.id)); invalidate() }} />
            <Avatar className="size-9" aria-hidden="true">
              {row.photoUrl && <AvatarImage src={row.photoUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />}
              <AvatarFallback className="text-xs">{row.name.trim().split(/\s+/).map(part => Array.from(part)[0]).slice(0, 2).join("").toUpperCase() || "?"}</AvatarFallback>
            </Avatar>
            <span className="min-w-0"><span className="font-medium">{row.name || t("未填写姓名", "Unnamed speaker")}</span><span className="ml-2 text-xs text-muted-foreground">{row.role === "co" ? t("共同讲者", "Co-speaker") : row.role === "guest" ? t("访客主讲者", "Guest primary speaker") : t("主讲者", "Primary speaker")}</span><span className="block break-all text-muted-foreground">{row.email || t("缺少有效邮箱，无法发送", "No valid email — cannot send")}</span></span>
          </label>)}
        </div>)}
      </div>}
      </div>
    </aside>

    <Dialog open={previewOpen} onOpenChange={setPreviewOpen}><DialogContent className="sm:max-w-2xl max-h-[90dvh] overflow-y-auto"><DialogHeader><DialogTitle>{t("实际邮件预览", "Personalized email preview")}</DialogTitle><DialogDescription>{t("逐一检查所选收件人的邮件。", "Review the exact email for each selected recipient.")}</DialogDescription></DialogHeader>
      {prepared && previewRow && <><Label htmlFor="email-preview-recipient">{t("收件人 / 议题", "Recipient / session")}</Label><select id="email-preview-recipient" className={selectClass} value={previewIndex} onChange={e => setPreviewIndex(Number(e.target.value))}>{prepared.preview.rows.map((row, i) => <option key={row.id} value={i}>{row.name} · {row.email} · {row.title}</option>)}</select><p className="text-xs break-all">{t("发件人：", "From: ")}{prepared.preview.from}</p><p className="text-xs break-all">{t("收件人：", "To: ")}{previewRow.email}</p><article className="space-y-4 rounded-lg border p-4"><h3 className="font-semibold break-words">{previewRow.subject}</h3><p className="whitespace-pre-wrap break-words text-sm">{previewRow.text}</p></article></>}
      <DialogFooter><Button onClick={() => setPreviewOpen(false)}>{t("完成预览", "Done reviewing")}</Button></DialogFooter>
    </DialogContent></Dialog>

    <Dialog open={confirmation} onOpenChange={open => { if (!busy) setConfirmation(open) }}><DialogContent showCloseButton={!busy} className="sm:max-w-xl max-h-[90dvh] overflow-y-auto"><DialogHeader><DialogTitle>{retryJob ? t("确认重试发送", "Confirm retry") : t("确认发送邮件", "Confirm email send")}</DialogTitle><DialogDescription>{t(`将向 ${new Set(confirmedRows.map(row => row.email)).size} 个邮箱发送 ${confirmedRows.length} 封个性化邮件。同一讲者的多个议题将分别发送。`, `Send ${confirmedRows.length} personalized emails to ${new Set(confirmedRows.map(row => row.email)).size} email addresses. Multiple sessions for the same speaker receive separate emails.`)}</DialogDescription></DialogHeader>
      <p className="text-sm break-all">{t("发件人：", "From: ")}{retryJob?.payload.from ?? prepared?.preview.from}</p>
      {retryJob && <p className="text-sm">{t("将使用原发送内容继续。已确认发送的邮件会跳过，其余邮件使用原发送标识重试。", "Continue with the original saved messages. Confirmed batches are skipped; remaining batches reuse their original send keys.")}</p>}
      <ul className="max-h-48 overflow-y-auto divide-y text-sm">{confirmedRows.map(row => <li key={row.id} className="py-2 break-words">{row.name} · {row.email}<span className="block text-muted-foreground">{row.subject}</span></li>)}</ul>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setConfirmation(false)}>{t("取消", "Cancel")}</Button><Button disabled={busy || !confirmedRows.length} onClick={send}><Send className="size-4" />{busy ? t("发送中…", "Sending…") : t("确认发送", "Confirm send")}</Button></DialogFooter>
    </DialogContent></Dialog>

    <Dialog open={!!historyJob} onOpenChange={open => { if (!open) setHistoryJob(null) }}><DialogContent className="sm:max-w-2xl max-h-[90dvh] overflow-y-auto"><DialogHeader><DialogTitle>{t("已保存的邮件", "Saved messages")}</DialogTitle><DialogDescription>{t("发送时保存的收件人与实际邮件正文。", "Recipients and personalized messages saved for this send.")}</DialogDescription></DialogHeader>
      {historyJob?.payload.rows.map((row, i) => <details key={row.id} className="border rounded-lg p-3 text-sm"><summary className="cursor-pointer break-words">{row.email} · {row.subject}</summary><p className="my-3 whitespace-pre-wrap break-words">{row.text}</p><p className="text-xs text-muted-foreground">{historyJob.provider_ids[i] ? `Resend ID: ${historyJob.provider_ids[i]}` : t("发送结果未确认", "Send not confirmed")}</p></details>)}
    </DialogContent></Dialog>
  </div>
}
