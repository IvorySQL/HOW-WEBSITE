"use client"

import { CFPPolicyGuide, CFPPolicyStatus, cfpGuideId } from "@/components/content/cfp-policy-summary"
import { PrivacyConfirmation } from "@/components/privacy-confirmation"
import { useLocale } from "@/lib/i18n/provider"

import { startTransition, useState, useEffect, useRef } from "react"
import Link from "next/link"
import Image from "next/image"
import { CoSpeakersFields } from "@/components/cfp/co-speakers-fields"
import type { CoSpeaker } from "@/lib/cfp/co-speakers"
import { CoSpeakersDetails } from "@/components/cfp/co-speakers-details"
import { PendingProposalActions } from "@/components/cfp/pending-proposal-actions"
import { createClient } from "@/lib/supabase/client"
import { AccountRequestError, prepareAccountRequest } from "@/lib/auth/prepare-account-request"
import { watchAuthUser } from "@/lib/auth/watch-auth-user"
import { CFPError, loadCFPData, ownedProposalPhoto, parseGuestProposalInput, parseProposalInput, uploadProposalPhoto } from "@/lib/cfp/service"
import type { CFPData, CFPErrorCode } from "@/lib/cfp/service"
import { cfpErrors } from "@/lib/cfp/messages"
import { prepareGuestPhoto } from "@/lib/cfp/guest-photo"
import { cfpDurationOptions, getCFPGuide, getCFPState } from "@/lib/cfp/settings"
import type { CFPType } from "@/lib/cfp/settings"
import { submitCFP, submitGuestCFP } from "./actions"
import { cfp, common } from "@/lib/i18n/translations"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "sonner"
import { Plus, ChevronRight, RotateCw, AlertCircle, CircleCheck, Copy, ArrowDown, ArrowUp } from "lucide-react"

const emptySpeaker = { full_name:"", company:"", position:"", bio:"" }
const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
const receiptKey = "how.cfp.receipt.v1"
const submissionPanelId = "cfp-submission"
type Receipt = { id: string; title?: string; emailStatus?: "sent" | "skipped" | "unavailable" }
type GuestAttempt = { fingerprint: string; values: ReturnType<typeof parseGuestProposalInput> }

function readReceipt(owner: string | null): Receipt | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(receiptKey) || "null")
    return saved?.owner === owner && typeof saved?.id === "string" && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(saved.id)
      ? { id: saved.id } : null
  } catch { return null }
}

function writeReceipt(id: string | null, owner: string | null = null) {
  try {
    if (id) sessionStorage.setItem(receiptKey, JSON.stringify({ id, owner }))
    else sessionStorage.removeItem(receiptKey)
  } catch { /* The current page still works when session storage is unavailable. */ }
}

function statusBadge(status: string, locale: "en" | "zh") {
  switch (status) {
    case "confirmed":
      return <Badge className="border-cyan-300 bg-cyan-100 text-cyan-900 dark:border-cyan-700 dark:bg-cyan-950 dark:text-cyan-200">{cfp.confirmed[locale]}</Badge>
    case "pending":
      return <Badge variant="secondary">{cfp.pending[locale]}</Badge>
    case "approved":
      return <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/50 dark:text-emerald-300 dark:border-emerald-800">{cfp.approved[locale]}</Badge>
    case "waitlisted":
      return <Badge className="border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">{cfp.waitlisted[locale]}</Badge>
    case "rejected":
      return <Badge variant="destructive">{cfp.rejected[locale]}</Badge>
    default:
      return <Badge variant="outline">{status}</Badge>
  }
}

export default function CFPPage() {
  const locale = useLocale()
  const [data, setData] = useState<CFPData | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [accountChanged, setAccountChanged] = useState(false)
  const [loadVersion, setLoadVersion] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<CFPErrorCode | null>(null)
  const [hasAttempt, setHasAttempt] = useState(false)
  const [tab, setTab] = useState("new")
  const pending = useRef(false)
  const attempt = useRef<{ fingerprint: string; id: string; values: ReturnType<typeof parseProposalInput> } | null>(null)
  const guestAttempt = useRef<GuestAttempt | null>(null)
  const [guestEmail, setGuestEmail] = useState("")
  const [guestConsent, setGuestConsent] = useState(false)
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const completed = useRef(false)
  const focusSubmission = useRef(false)
  const receiptHeading = useRef<HTMLHeadingElement>(null)
  const draftOwner = useRef<string | null | undefined>(undefined)
  const identity = useRef<{ userId: string | null | undefined; version: number }>({ userId: undefined, version: 0 })
  const user = data?.user
  const sessions = data?.sessions || []
  const policy = data?.policy
  const policyState = policy ? getCFPState(policy) : "closed"
  const guide = policy ? getCFPGuide(policy, locale) : null

  const [title, setTitle] = useState("")
  const [abstract, setAbstract] = useState("")
  const [language, setLanguage] = useState(locale)
  const [coSpeakers, setCoSpeakers] = useState<CoSpeaker[]>([])
  const [coPhotoBusy, setCoPhotoBusy] = useState(false)
  const [outline, setOutline] = useState("")
  const [speaker, setSpeaker] = useState(emptySpeaker)
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const [guestPhoto, setGuestPhoto] = useState<string | undefined>(undefined)
  const [uploading, setUploading] = useState(false)
  const [photoError, setPhotoError] = useState(false)
  const [duration, setDuration] = useState("30")
  const [sessionType, setSessionType] = useState<CFPType>("talk")
  const selectedType = policy?.sessionTypes.includes(sessionType) ? sessionType : policy?.sessionTypes[0] ?? "talk"
  const durations = cfpDurationOptions[selectedType]
  const selectedDuration = durations.includes(Number(duration)) ? duration : String(durations[0])
  const profilePhoto = data?.speaker?.avatar_url
  const mayUseAvatar = profilePhoto && user && ownedProposalPhoto(profilePhoto,user.id)
  const photoPreview = user ? photoUrl : guestPhoto ? `data:image/jpeg;base64,${guestPhoto}` : null
  const zh = locale === "zh"
  const needsRecovery = submitError === "operation_failed" && hasAttempt
  const submitErrorMessage = needsRecovery
    ? (zh ? "暂时无法确认组委会是否收到提案。请点击「确认上次提交结果」，无需重新填写。"
      : "We could not confirm that your proposal was received. Use “Check last submission” without filling out the form again.")
    : !user && submitError === "request_conflict"
      ? (zh ? "本次请求和已收到的提案不一致，请联系组委会核对。"
        : "This request does not match the proposal received. Contact the organizers to check it.")
      : submitError ? cfpErrors[submitError][locale] : null

  useEffect(() => {
    let active = true
    const version = identity.current.version
    async function load() {
      try {
        const result = await loadCFPData(createClient())
        if (!active || version !== identity.current.version) return
        if (identity.current.userId !== undefined && identity.current.userId !== (result.user?.id || null)) {
          setAccountChanged(true)
          return
        }
        if (result.user && draftOwner.current !== result.user.id) {
          const p = result.speaker
          setSpeaker({
            full_name: p?.full_name || String(result.user.user_metadata?.full_name || ""),
            company: p?.company || "", position: p?.position || "",
            bio: locale === "zh" ? p?.bio_zh || "" : p?.bio || "",
          })
          setPhotoUrl(p?.avatar_url && ownedProposalPhoto(p.avatar_url, result.user.id) ? p.avatar_url : null)
        }
        draftOwner.current = result.user?.id || null
        let saved = readReceipt(draftOwner.current)
        if (saved && result.sessions.some(row => row.id === saved?.id && row.withdrawn_at)) { writeReceipt(null); saved = null; setReceipt(null); completed.current = false }
        if (saved && !completed.current) {
          completed.current = true
          setReceipt(saved)
          if (result.user) setTab("submissions")
        }
        setData(result)
        setLoadError(false)
      } catch { if (active && version === identity.current.version) setLoadError(true) }
      finally { if (active && version === identity.current.version) setLoading(false) }
    }
    void load()
    return () => { active = false }
  }, [loadVersion,locale])

  useEffect(() => {
    const stop = watchAuthUser(createClient().auth, user => {
      const next = user?.id || null
      const previous = identity.current.userId !== undefined ? identity.current.userId : draftOwner.current
      identity.current.userId = next
      if (previous === undefined || previous === next) return
      identity.current.version++
      draftOwner.current = undefined
      attempt.current = null
      guestAttempt.current = null
      setGuestEmail(""); setGuestConsent(false); setReceipt(null); writeReceipt(null)
      completed.current = false
      setHasAttempt(false)
      setData(null)
      setAccountChanged(true)
      setLoading(false)
      setSubmitError(null)
      pending.current = false
      setSubmitting(false)
      setTitle(""); setAbstract(""); setOutline(""); setCoSpeakers([]); setCoPhotoBusy(false); setSpeaker(emptySpeaker)
      setPhotoUrl(null); setGuestPhoto(undefined); setPhotoError(false); setUploading(false); setLanguage(locale)
      setDuration("30"); setSessionType("talk")
    })
    return stop
  }, [locale])

  useEffect(() => {
    if (receipt) receiptHeading.current?.focus()
  }, [receipt])

  function confirmReceipt(id: string, proposalTitle: string, owner: string | null, emailStatus?: Receipt["emailStatus"]) {
    completed.current = true
    setReceipt({ id, title: proposalTitle, emailStatus })
    writeReceipt(id, owner)
  }

  function startAnotherProposal() {
    if (pending.current) return
    completed.current = false
    setReceipt(null)
    writeReceipt(null)
    setGuestConsent(false)
    setTab("new")
  }

  useEffect(() => {
    // A same-page menu link must also leave the submission receipt screen.
    function openFromMenu() {
      if (pending.current) return
      focusSubmission.current = true
      startAnotherProposal()
    }
    window.addEventListener("how:cfp:new-proposal", openFromMenu)
    if (focusSubmission.current) {
      focusSubmission.current = false
      const panel = document.getElementById(submissionPanelId)
      panel?.focus({ preventScroll: true })
      panel?.scrollIntoView({ block: "start" })
    }
    return () => window.removeEventListener("how:cfp:new-proposal", openFromMenu)
  })

  function goToSubmission() {
    if (pending.current || completed.current) return
    setTab("new")
    const panel = document.getElementById(submissionPanelId)
    panel?.focus({ preventScroll: true })
    panel?.scrollIntoView({ block: "start" })
  }

  function retryLoad() {
    setLoading(true)
    setLoadError(false)
    setAccountChanged(false)
    setLoadVersion(version => version + 1)
  }

  async function uploadPhoto(file?: File) {
    if (!file || uploading || submitting) return
    const version = identity.current.version, owner = user?.id ?? null
    const stillOwns = () => draftOwner.current === owner && identity.current.version === version
    setUploading(true); setPhotoError(false)
    try {
      if (owner) {
        const photo = await uploadProposalPhoto(createClient(), owner, file)
        if (stillOwns()) setPhotoUrl(photo)
      } else {
        const photo = await prepareGuestPhoto(file)
        if (stillOwns()) setGuestPhoto(photo)
      }
    } catch { if (stillOwns()) setPhotoError(true) }
    finally { if (stillOwns()) setUploading(false) }
  }

  function handleSubmit(e: React.SyntheticEvent, recover = false) {
    e.preventDefault()
    if (pending.current || completed.current || uploading || coPhotoBusy || (!recover && needsRecovery)) return
    setSubmitError(null)
    const savedAttempt = recover ? attempt.current : null
    const savedGuestAttempt = recover ? guestAttempt.current : null
    if (recover && !(user ? savedAttempt : savedGuestAttempt)) return
    if (policyState !== "open" && !recover) { setSubmitError("cfp_closed"); return }
    const fields = { title, abstract, coSpeakers, duration:Number(selectedDuration), type:selectedType,
      proposalDetails:{ language,...speaker,outline,photo_url:photoUrl } }
    if (!user) {
      submitAsGuest({ ...fields, guestPhoto, proposalDetails: { ...fields.proposalDetails, photo_url: null } }, savedGuestAttempt)
      return
    }
    const fingerprint = savedAttempt?.fingerprint ?? JSON.stringify(fields)
    const id = savedAttempt?.id ?? (attempt.current?.fingerprint === fingerprint ? attempt.current.id : crypto.randomUUID())
    let values
    try { values = savedAttempt?.values ?? parseProposalInput({ ...fields, requestId: id, expectedUserId: user.id }) }
    catch (error) { setSubmitError(error instanceof CFPError ? error.code : "invalid_input"); return }
    if (values.expectedUserId !== user.id) { setSubmitError("account_changed"); return }
    const preserveDraft = recover && fingerprint !== JSON.stringify(fields)
    attempt.current = { fingerprint, id, values }
    setHasAttempt(true)
    pending.current = true
    setSubmitting(true)
    const owner = user.id
    const version = identity.current.version
    startTransition(async () => {
      try {
        await prepareAccountRequest(createClient().auth, owner)
        if (draftOwner.current !== owner || identity.current.version !== version) return
        const result = await submitCFP(values)
        if (draftOwner.current !== owner || identity.current.version !== version) return
        if (!result.success) { setSubmitError(result.code); return }
        setData(previous => previous ? {
          ...previous,
          sessions: [result.data, ...previous.sessions.filter(session => session.id !== result.data.id)],
          speaker: values.proposalDetails && previous.speaker ? {
            ...previous.speaker,
            full_name: values.proposalDetails.full_name,
            company: values.proposalDetails.company,
            position: values.proposalDetails.position,
            [values.proposalDetails.language === "zh" ? "bio_zh" : "bio"]: values.proposalDetails.bio,
            avatar_url: values.proposalDetails.photo_url,
          } : previous.speaker,
        } : previous)
        attempt.current = null
        setHasAttempt(false)
        confirmReceipt(result.data.id, result.data.title, owner)
        if (!preserveDraft) {
          setTitle("")
          setAbstract("")
          setOutline("")
          setCoSpeakers([])
          setDuration("30")
          setSessionType("talk")
        }
        setTab("submissions")
      } catch (error) { if (draftOwner.current === owner && identity.current.version === version) setSubmitError(error instanceof AccountRequestError ? error.code : "operation_failed") }
      finally { if (identity.current.version === version) { pending.current = false; setSubmitting(false) } }
    })
  }

  function submitAsGuest(fields: Omit<GuestAttempt["values"], "requestId" | "email" | "privacyAccepted">, saved: GuestAttempt | null) {
    const input = { ...fields, email: guestEmail.trim(), privacyAccepted: guestConsent }
    const currentFingerprint = JSON.stringify(input)
    const fingerprint = saved?.fingerprint ?? currentFingerprint
    const prior = saved ?? (guestAttempt.current?.fingerprint === fingerprint ? guestAttempt.current : null)
    let values
    try { values = prior?.values ?? parseGuestProposalInput({ ...input, requestId: crypto.randomUUID() }) }
    catch { setSubmitError("invalid_input"); return }
    guestAttempt.current = { fingerprint, values }
    setHasAttempt(true)
    const version = identity.current.version
    pending.current = true
    setSubmitting(true)
    startTransition(async () => {
      try {
        const result = await submitGuestCFP(values)
        if (identity.current.version !== version || draftOwner.current !== null) return
        if (!result.success) { setSubmitError(result.code); return }
        guestAttempt.current = null
        setHasAttempt(false)
        confirmReceipt(result.id, values.title, null, result.receiptEmail)
        if (fingerprint === currentFingerprint) {
          setTitle(""); setAbstract(""); setOutline(""); setCoSpeakers([]); setCoPhotoBusy(false); setGuestPhoto(undefined); setPhotoError(false); setDuration("30"); setSessionType("talk")
        }
      } catch { if (identity.current.version === version) setSubmitError("operation_failed") }
      finally { if (identity.current.version === version) { pending.current = false; setSubmitting(false) } }
    })
  }

  if (loading) {
    return <div className="max-w-3xl mx-auto px-4 py-16 text-center text-muted-foreground">{common.loading[locale]}</div>
  }

  if (loadError || accountChanged) return (
    <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
      <h1 className="text-3xl font-bold">{cfp.title[locale]}</h1>
      <p role="alert" className="text-muted-foreground">{cfpErrors[accountChanged ? "account_changed" : "load_failed"][locale]}</p>
      <Button onClick={retryLoad} variant="outline"><RotateCw className="h-4 w-4" />{locale === "zh" ? "重试" : "Retry"}</Button>
    </div>
  )

  return (
    <div className={`mx-auto px-4 py-8 sm:px-6 sm:py-12 lg:px-8 ${guide ? "grid max-w-7xl items-start gap-8 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:gap-10" : "max-w-3xl"}`}>
      <div className="min-w-0">
      <header className="mb-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
          <h1 className="text-3xl font-bold sm:text-4xl">{cfp.title[locale]}</h1>
          {guide && <a href={`#${cfpGuideId}`} className="inline-flex min-h-9 items-center gap-1.5 text-sm font-medium text-emerald-700 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4 lg:hidden dark:text-emerald-400">
            {zh ? "查看征稿说明" : "Read the CFP guide"}<ArrowDown className="size-4 shrink-0" aria-hidden="true" />
          </a>}
        </div>
        {policy && <CFPPolicyStatus policy={policy} locale={locale} />}
        {!user && !receipt && policyState === "open" && <p className="text-sm text-muted-foreground">{zh ? "无需登录即可投稿。" : "No account is required to submit."}</p>}
      </header>
      {receipt && <section aria-labelledby="cfp-receipt-title" className="mb-8 space-y-4 rounded-lg border border-emerald-300 bg-emerald-50 p-5 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-50 sm:p-6">
        <div role="status" className="space-y-2">
          <h2 id="cfp-receipt-title" ref={receiptHeading} tabIndex={-1} className="flex scroll-mt-24 items-center gap-2 text-xl font-semibold">
            <CircleCheck className="size-6 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
            {zh ? "提案提交成功" : "Proposal submitted successfully"}
          </h2>
          {receipt.title && <p className="break-words font-medium">{receipt.title}</p>}
          <p className="text-sm">{zh ? "大会组委会已收到你的提案，无需重复提交。" : "The organizers have received your proposal. No need to submit it again."}</p>
          {receipt.emailStatus === "sent" && <p className="text-sm">{zh ? "确认邮件已发送至您填写的联系邮箱，请查收。" : "A receipt email has been sent to your contact email address."}</p>}
          {receipt.emailStatus === "unavailable" && <p className="text-sm">{zh ? "您的提案已保存，但确认邮件暂时无法发送。请保存下方提案编号，无需重复投稿。" : "Your proposal is saved, but we could not confirm the receipt email was sent. Keep the reference below; you do not need to submit again."}</p>}
          <p className="break-all text-sm">{zh ? "提案编号：" : "Proposal reference: "}<code>{receipt.id}</code></p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={async () => {
            try { await navigator.clipboard.writeText(receipt.id); toast.success(zh ? "已复制提案编号" : "Reference copied") }
            catch { toast.error(zh ? "无法自动复制，请手动选中编号复制。" : "Could not copy automatically. Select the reference and copy it manually.") }
          }}><Copy />{zh ? "复制编号" : "Copy reference"}</Button>
          {policyState === "open" && <Button type="button" variant="outline" onClick={startAnotherProposal}><Plus />{zh ? "提交另一篇" : "Submit another proposal"}</Button>}
        </div>
      </section>}
      {(!receipt || user) && <Tabs id={submissionPanelId} tabIndex={-1} className="scroll-mt-24 focus:outline-none" value={tab} onValueChange={value => {
        if (pending.current) return
        if (value === "new" && receipt) startAnotherProposal()
        else setTab(value)
      }}>
        <TabsList className="mb-3">
          <TabsTrigger value="new" disabled={submitting}>
            <Plus className="h-4 w-4 mr-1" />
            {cfp.submitTitle[locale]}
          </TabsTrigger>
          {user && <TabsTrigger value="submissions" disabled={submitting}>
            {locale === "zh" ? "我的提案" : "My Proposals"}
            {sessions.length > 0 && (
              <span className="ml-2 text-xs bg-zinc-800 px-2 py-0.5 rounded-full">{sessions.length}</span>
            )}
          </TabsTrigger>}
        </TabsList>

        <TabsContent value="new">
          {receipt ? null : policyState !== "open" ? <div className="space-y-4 border-y py-8">
            <p role="status" className="text-muted-foreground">{user
              ? (zh ? "当前不接受新提案，已提交提案仍可在“我的提案”查看。" : "New proposals are not being accepted. Existing proposals remain available in My Proposals.")
              : (zh ? "当前不接受新提案。" : "New proposals are not being accepted.")}</p>
            {submitErrorMessage && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{submitErrorMessage}</p>}
            <div className="flex flex-wrap gap-3">
              {hasAttempt && <Button type="button" variant="outline" disabled={submitting} onClick={event => handleSubmit(event, true)}><RotateCw />{locale === "zh" ? "确认上次提交结果" : "Check last submission"}</Button>}
              <Button type="button" variant="outline" onClick={retryLoad} disabled={submitting}><RotateCw />{locale === "zh" ? "更新征稿信息" : "Refresh CFP information"}</Button>
            </div>
          </div> :
          <Card>
            <CardHeader><CardTitle>{cfp.submitTitle[locale]}</CardTitle></CardHeader>
            <CardContent>
              <form onSubmit={event => handleSubmit(event)} className="space-y-5" aria-busy={submitting || uploading}>
                <fieldset disabled={submitting || uploading || coPhotoBusy} className="space-y-5 min-w-0">
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="space-y-2">
                      <Label htmlFor="cfp-language">{zh ? "投稿语言" : "Proposal language"}</Label>
                      <select id="cfp-language" className={selectClass} value={language} onChange={e => {
                        const next = e.target.value as typeof language
                        if (user && data?.speaker) {
                          const currentBio = (language === "zh" ? data.speaker.bio_zh : data.speaker.bio) || ""
                          if (speaker.bio === currentBio) setSpeaker(current => ({ ...current, bio: (next === "zh" ? data.speaker?.bio_zh : data.speaker?.bio) || "" }))
                        }
                        setLanguage(next)
                      }}>
                        <option value="zh">中文</option><option value="en">English</option>
                      </select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="cfp-type">{cfp.typeLabel[locale]}</Label>
                      <select id="cfp-type" className={selectClass} value={selectedType} onChange={e => { setSessionType(e.target.value as CFPType); setDuration("30") }}>
                        {policy?.sessionTypes.map(type => <option key={type} value={type}>{cfp[type][locale]}</option>)}
                      </select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="cfp-duration">{cfp.durationLabel[locale]}</Label>
                      {durations.length === 1 ? <output id="cfp-duration" className={selectClass + " flex items-center"}>{selectedDuration}</output> :
                        <select id="cfp-duration" className={selectClass} value={selectedDuration} onChange={e => setDuration(e.target.value)}>
                          {durations.map(value => <option key={value} value={value}>{value}</option>)}
                        </select>}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="title">{cfp.titleLabel[locale]} *</Label>
                    <Input id="title" value={title} onChange={e => setTitle(e.target.value)} maxLength={200} required lang={language} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="abstract">{cfp.abstractLabel[locale]} *</Label>
                    <Textarea id="abstract" value={abstract} onChange={e => setAbstract(e.target.value)} rows={4} maxLength={10000} required lang={language} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="cfp-outline">{zh ? "议题大纲（选填）" : "Proposal outline (optional)"}</Label>
                    <Textarea id="cfp-outline" value={outline} onChange={e => setOutline(e.target.value)} rows={4} maxLength={6000} lang={language} />
                  </div>
                  <div className="space-y-4 border-t pt-5">
                    <h2 className="font-semibold">{zh ? "讲者资料" : "Speaker details"}</h2>
                    {user && <p className="text-sm text-muted-foreground">{zh ? "已填入你的个人资料。提交提案时，此处的姓名、单位、职位、对应投稿语言的简介和照片将同步更新到你的个人资料。" : "These details come from your profile. Submitting updates your profile name, organization, job title, bio in the proposal language, and photo."}</p>}
                    <div className="grid gap-4 sm:grid-cols-3">
                      {([
                        ["full_name",zh ? "姓名" : "Name","name",128],
                        ["company",zh ? "单位" : "Organization","organization",200],
                        ["position",zh ? "职位" : "Job title","organization-title",200],
                      ] as const).map(([key,label,autoComplete,maxLength]) => <div key={key} className="space-y-2">
                        <Label htmlFor={`cfp-${key}`}>{label} *</Label>
                        <Input id={`cfp-${key}`} value={speaker[key]} autoComplete={autoComplete} maxLength={maxLength} required
                          onChange={e => setSpeaker(current => ({...current,[key]:e.target.value}))} />
                      </div>)}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="cfp-bio">{zh ? "个人简介" : "Speaker bio"} *</Label>
                      <Textarea id="cfp-bio" value={speaker.bio} onChange={e => setSpeaker(current => ({...current,bio:e.target.value}))} rows={4} maxLength={4000} required lang={language} />
                    </div>
                    {!user && <div className="space-y-2">
                      <Label htmlFor="cfp-guest-email">{zh ? "联系邮箱" : "Contact email"} *</Label>
                      <Input id="cfp-guest-email" type="email" autoComplete="email" maxLength={254} required value={guestEmail} onChange={e => setGuestEmail(e.target.value)} />
                    </div>}
                    <div className="space-y-2">
                      <Label htmlFor="cfp-photo">{zh ? "个人照片（选填）" : "Speaker photo (optional)"}</Label>
                      <Input id="cfp-photo" type="file" accept="image/jpeg,image/png,image/webp" aria-describedby="cfp-photo-hint" onChange={e => {
                        const file = e.target.files?.[0]
                        e.target.value = ""
                        void uploadPhoto(file)
                      }} />
                      <p id="cfp-photo-hint" className="text-xs text-muted-foreground">{zh ? "JPEG、PNG 或 WebP，不超过 5 MB。" : "JPEG, PNG or WebP, up to 5 MB."}</p>
                      {photoPreview && <Image src={photoPreview} alt={zh ? "讲者照片预览" : "Speaker photo preview"} width={160} height={160} unoptimized className="h-40 w-40 rounded-lg border object-contain" />}
                      <div className="flex flex-wrap items-center gap-2">
                        {mayUseAvatar && <Button type="button" variant="outline" size="sm" onClick={() => { setPhotoUrl(profilePhoto); setPhotoError(false) }}>{zh ? "使用账号头像" : "Use profile photo"}</Button>}
                        {photoPreview && <Button type="button" variant="ghost" size="sm" onClick={() => { setPhotoUrl(null); setGuestPhoto(undefined); setPhotoError(false) }}>{zh ? "移除照片" : "Remove photo"}</Button>}
                      </div>
                      {uploading && <p role="status" className="text-sm">{zh ? "正在处理照片…" : "Preparing photo…"}</p>}
                      {photoError && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{zh ? "无法添加照片，请换一张符合要求的图片重试。" : "Could not attach this photo. Try another image that meets the requirements."}</p>}
                    </div>
                  </div>
                  <CoSpeakersFields key={user?.id || "guest"} value={coSpeakers} onChange={setCoSpeakers} locale={locale} onBusyChange={setCoPhotoBusy} />
                  {!user && <PrivacyConfirmation id="cfp-guest-privacy" locale={locale} checked={guestConsent} disabled={submitting} onChange={setGuestConsent} />}
                </fieldset>
                {submitErrorMessage && <div role="alert" className="flex gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"><AlertCircle className="h-4 w-4 shrink-0 mt-0.5" /><p>{submitErrorMessage}</p></div>}
                {submitError && hasAttempt && <Button type="button" variant="outline" disabled={submitting} onClick={event => handleSubmit(event, true)}><RotateCw />{locale === "zh" ? "确认上次提交结果" : "Check last submission"}</Button>}
                {(submitError === "cfp_options_changed" || submitError === "cfp_closed" || (submitError === "operation_failed" && !needsRecovery)) && <Button type="button" variant="outline" onClick={retryLoad} disabled={submitting}><RotateCw />{locale === "zh" ? "更新征稿信息" : "Refresh CFP information"}</Button>}
                <Button type="submit" className="bg-emerald-600 hover:bg-emerald-500 w-full" disabled={submitting || uploading || coPhotoBusy || needsRecovery || (!user && !guestConsent)}>
                  {submitting ? cfp.submitting[locale] : cfp.submit[locale]}
                </Button>
              </form>
              {!user && <Button variant="link" render={<Link href="/auth/login?redirect=/cfp" />} nativeButton={false} className="mt-3 px-0">
                {zh ? "登录查看账号下的提案" : "Sign in to view account proposals"}<ChevronRight className="h-4 w-4" />
              </Button>}
            </CardContent>
          </Card>}
        </TabsContent>

        <TabsContent value="submissions">
          {sessions.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <p>{cfp.noSubmissions[locale]}</p>
            </div>
          ) : (
            <div className="space-y-4">
              {sessions.map((session) => (
                <Card key={session.id}>
                  <CardContent className="p-5">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap mb-2">
                          {session.withdrawn_at ? <Badge variant="outline">{zh ? "已撤回" : "Withdrawn"}</Badge> : statusBadge(session.status, locale)}
                          <Badge variant="outline" className="text-zinc-400 border-zinc-700">
                            {session.duration} {zh ? "分钟" : "min"} · {cfp[session.type][locale]}
                            {session.proposal_details && (session.proposal_details.language === "zh" ? " · 中文" : " · English")}
                          </Badge>
                        </div>
                        <h3 className="break-words font-medium mb-1">{session.title}</h3>
                        {session.title_zh && (
                          <p className="text-sm text-muted-foreground mb-2">{session.title_zh}</p>
                        )}
                        <p className="text-sm text-zinc-400 line-clamp-2">{session.abstract}</p>
                        <CoSpeakersDetails speakers={session.co_speakers} locale={locale} />
                        {data?.user && <PendingProposalActions key={`${data.user.id}:${session.id}`} proposal={session} ownerId={data.user.id} locale={locale} onSaved={saved => {
                          if (draftOwner.current !== data.user?.id) return
                          setData(current => current ? { ...current, sessions: current.sessions.map(row => row.id === saved.id ? saved : row) } : current)
                          if (saved.withdrawn_at && receipt?.id === saved.id) { writeReceipt(null); setReceipt(null); completed.current = false }
                        }} />}
                        {session.admin_feedback && (
                          <div className="mt-3 p-3 bg-zinc-800/50 rounded-lg border border-zinc-700">
                            <p className="text-xs text-muted-foreground mb-1">{cfp.pending[locale] === "Pending Review" ? "Admin Feedback" : "管理员反馈"}:</p>
                            <p className="text-sm text-zinc-300">{session.admin_feedback}</p>
                          </div>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>}
      </div>
      {guide && <aside aria-label={zh ? "征稿说明" : "CFP guide"} className="min-w-0 rounded-xl border bg-card p-5 sm:p-6 lg:sticky lg:top-24 lg:max-h-[calc(100dvh-8rem)] lg:overflow-y-auto lg:overscroll-contain">
        <CFPPolicyGuide guide={guide} locale={locale} className="">
        {policyState === "open" && !receipt && <Button type="button" variant="link" className="min-h-9 px-0 text-emerald-700 lg:hidden dark:text-emerald-400" aria-controls={submissionPanelId} disabled={submitting} onClick={goToSubmission}>
          <ArrowUp aria-hidden="true" />{zh ? "返回投稿表单" : "Back to the submission form"}
        </Button>}
        </CFPPolicyGuide>
      </aside>}
    </div>
  )
}
