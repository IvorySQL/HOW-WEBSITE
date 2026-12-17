"use client"

import { useEffect, useRef, useState } from "react"
import { CoSpeakersFields } from "./co-speakers-fields"
import type { CoSpeaker } from "@/lib/cfp/co-speakers"
import { manageCFP } from "@/app/cfp/actions"
import type { Proposal } from "@/lib/cfp/service"
import { cfpDurationOptions, cfpSessionTypes, type CFPType } from "@/lib/cfp/settings"
import { cfpErrors } from "@/lib/cfp/messages"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { toast } from "sonner"

export function PendingProposalActions({ proposal, ownerId, locale, onSaved }: {
  proposal: Proposal; ownerId: string; locale: "en" | "zh"; onSaved: (proposal: Proposal) => void
}) {
  const zh = locale === "zh"
  const [mode, setMode] = useState<"edit" | "withdraw" | null>(null)
  const [coSpeakers, setCoSpeakers] = useState<CoSpeaker[]>(proposal.co_speakers ?? [])
  const [photoBusy, setPhotoBusy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [type, setType] = useState<CFPType>(proposal.type)
  const [duration, setDuration] = useState(proposal.duration)
  const active = useRef(false)
  const saving = useRef(false)
  useEffect(() => { active.current = true; return () => { active.current = false } }, [])
  if (proposal.status !== "pending" || proposal.withdrawn_at) return null
  const durations = [...cfpDurationOptions[type]]
  if (!proposal.proposal_details && type === proposal.type && !durations.includes(proposal.duration)) durations.push(proposal.duration)

  async function save(form: HTMLFormElement) {
    if (saving.current || photoBusy) return
    saving.current = true; setBusy(true); setError("")
    const fields = new FormData(form)
    const withdrawing = mode === "withdraw"
    const input = { id: proposal.id, expectedUserId: ownerId, expectedUpdatedAt: proposal.updated_at,
      ...(!withdrawing ? { title: fields.get("title"), abstract: fields.get("abstract"),
        titleZh: fields.get("titleZh") || "", abstractZh: fields.get("abstractZh") || "",
        outline: fields.get("outline") || "", type, duration, coSpeakers } : {}),
    }
    try {
      const result = await manageCFP(input, withdrawing)
      if (!active.current) return
      if (!result.success) {
        setError(result.code === "operation_failed" ? (zh ? "保存失败，请重试。" : "Could not save your changes. Please retry.") : cfpErrors[result.code][locale])
        return
      }
      onSaved(result.data); setMode(null)
      toast.success(withdrawing ? (zh ? "提案已撤回" : "Proposal withdrawn") : (zh ? "提案已更新" : "Proposal updated"))
    } catch { if (active.current) setError(zh ? "保存失败，请重试。" : "Could not save your changes. Please retry.") }
    finally { saving.current = false; if (active.current) setBusy(false) }
  }

  return <div className="mt-3 flex gap-2">
    <Button size="sm" variant="outline" onClick={() => { setCoSpeakers(proposal.co_speakers ?? []); setType(proposal.type); setDuration(proposal.duration); setError(""); setMode("edit") }}>{zh ? "编辑提案" : "Edit proposal"}</Button>
    <Button size="sm" variant="outline" onClick={() => { setError(""); setMode("withdraw") }}>{zh ? "撤回提案" : "Withdraw proposal"}</Button>
    <Dialog open={mode !== null} onOpenChange={open => { if (!open && !saving.current && !photoBusy) setMode(null) }}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto" showCloseButton={!busy && !photoBusy}>
        <DialogTitle>{mode === "withdraw" ? (zh ? "撤回提案？" : "Withdraw proposal?") : (zh ? "编辑提案" : "Edit proposal")}</DialogTitle>
        <DialogDescription>{mode === "withdraw"
          ? (zh ? "撤回后管理员将无法看到此提案。提案会保留在你的历史记录中，无法恢复。" : "This proposal will disappear from admin review. It will remain in your history and cannot be restored.")
          : (zh ? "待审核的提案可以修改，保存后仍为待审核状态。" : "You can edit this proposal while it is pending review. Saving keeps it pending review.")}</DialogDescription>
        <form onSubmit={event => { event.preventDefault(); void save(event.currentTarget) }} className="space-y-4">
          {mode === "edit" && <fieldset disabled={busy || photoBusy} className="space-y-4">
            <label className="block space-y-1">{zh ? "标题" : "Title"}<Input name="title" required maxLength={200} defaultValue={proposal.title} /></label>
            <label className="block space-y-1">{zh ? "摘要" : "Abstract"}<Textarea name="abstract" required maxLength={10000} rows={7} defaultValue={proposal.abstract} /></label>
            {!proposal.proposal_details && <>
              <label className="block space-y-1">{zh ? "中文标题" : "Chinese title"}<Input name="titleZh" maxLength={200} defaultValue={proposal.title_zh || ""} /></label>
              <label className="block space-y-1">{zh ? "中文摘要" : "Chinese abstract"}<Textarea name="abstractZh" maxLength={10000} defaultValue={proposal.abstract_zh || ""} /></label>
            </>}
            {proposal.proposal_details && <label className="block space-y-1">{zh ? "大纲" : "Outline"}<Textarea name="outline" maxLength={6000} rows={5} defaultValue={proposal.proposal_details.outline} /></label>}
            <label className="block space-y-1">{zh ? "类型" : "Session type"}<select className="block w-full rounded border bg-background p-2" value={type} onChange={event => { const next = event.target.value as CFPType; setType(next); setDuration(cfpDurationOptions[next][0]) }}>
              {cfpSessionTypes.map(value => <option key={value} value={value}>{value}</option>)}
            </select></label>
            <label className="block space-y-1">{zh ? "时长（分钟）" : "Duration (minutes)"}<select className="block w-full rounded border bg-background p-2" value={duration} onChange={event => setDuration(Number(event.target.value))}>
              {durations.map(value => <option key={value} value={value}>{value}</option>)}
            </select></label>
          </fieldset>}
          {mode === "edit" && <CoSpeakersFields value={coSpeakers} onChange={setCoSpeakers} locale={locale} disabled={busy} onBusyChange={setPhotoBusy} />}
          {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy || photoBusy} onClick={() => setMode(null)}>{zh ? "取消" : "Cancel"}</Button>
            <Button type="submit" variant={mode === "withdraw" ? "destructive" : "default"} disabled={busy || photoBusy}>{busy ? (zh ? "保存中…" : "Saving…") : mode === "withdraw" ? (zh ? "确认撤回" : "Withdraw proposal") : (zh ? "保存修改" : "Save changes")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  </div>
}
