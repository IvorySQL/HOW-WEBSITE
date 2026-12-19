"use client"

import { useEffect, useRef, useState } from "react"
import Image from "next/image"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Button } from "@/components/ui/button"
import { prepareCoSpeakerPhoto, type CoSpeaker } from "@/lib/cfp/co-speakers"

export function CoSpeakersFields({ value, onChange, locale, disabled = false, onBusyChange }: {
  value: CoSpeaker[]; onChange: (value: CoSpeaker[]) => void; locale: "en" | "zh"; disabled?: boolean; onBusyChange: (busy: boolean) => void
}) {
  const zh = locale === "zh"
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<number | null>(null)
  const active = useRef(false)
  const processing = useRef(false)
  useEffect(() => { active.current = true; return () => { active.current = false } }, [])
  function update(index: number, patch: Partial<CoSpeaker>) { onChange(value.map((speaker, i) => i === index ? { ...speaker, ...patch } : speaker)) }
  async function attach(index: number, file: File) {
    if (processing.current) return
    processing.current = true; setBusy(true); onBusyChange(true); setError(null)
    try {
      const photo = await prepareCoSpeakerPhoto(file)
      if (active.current) update(index, { photo })
    } catch { if (active.current) setError(index) }
    finally { processing.current = false; if (active.current) { setBusy(false); onBusyChange(false) } }
  }
  return <fieldset disabled={disabled || busy} className="space-y-4 rounded-lg border p-4 min-w-0">
    <legend className="px-1 font-medium">{zh ? "共同讲者（选填，最多两位）" : "Co-speakers (optional, maximum 2)"}</legend>
    {value.map((speaker, index) => <div key={index} className="space-y-3 border-b pb-4">
      <div className="flex items-center justify-between gap-2"><h4 className="font-medium">{zh ? "共同讲者" : "Co-speaker"} {index + 1}</h4>
        <Button type="button" size="sm" variant="ghost" onClick={() => { onChange(value.filter((_, i) => i !== index)); setError(null) }}>{zh ? "移除" : "Remove"}</Button>
      </div>
      <label className="block space-y-1">{zh ? "姓名" : "Name"}<Input value={speaker.name} required maxLength={128} onChange={e => update(index, { name: e.target.value })} /></label>
      <label className="block space-y-1">{zh ? "邮箱" : "Email"}<Input type="email" value={speaker.email} required maxLength={254} onChange={e => update(index, { email: e.target.value })} /></label>
      <label className="block space-y-1">{zh ? "单位" : "Company"}<Input value={speaker.company} required maxLength={200} onChange={e => update(index, { company: e.target.value })} /></label>
      <label className="block space-y-1">{zh ? "简介" : "Bio"}<Textarea value={speaker.bio} rows={4} required maxLength={4000} onChange={e => update(index, { bio: e.target.value })} /></label>
      <label className="block space-y-1">{zh ? "照片（选填）" : "Photo (optional)"}<Input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void attach(index, file) }} /></label>
      <p className="text-xs text-muted-foreground">{zh ? "JPEG、PNG 或 WebP，不超过 5 MB。照片将自动压缩。" : "JPEG, PNG or WebP, up to 5 MB. Photos are compressed automatically."}</p>
      {speaker.photo && <div className="space-y-2"><Image src={`data:image/jpeg;base64,${speaker.photo}`} alt={speaker.name || (zh ? "共同讲者照片" : "Co-speaker photo")} width={120} height={120} unoptimized className="h-30 w-30 rounded-lg object-contain" />
        <Button type="button" variant="ghost" size="sm" onClick={() => update(index, { photo: null })}>{zh ? "移除照片" : "Remove photo"}</Button></div>}
      {error === index && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{zh ? "无法添加照片，请尝试另一张图片。" : "Could not attach this photo. Try another image."}</p>}
    </div>)}
    {busy && <p role="status">{zh ? "正在处理照片…" : "Preparing photo…"}</p>}
    {value.length < 2 && <Button type="button" variant="outline" onClick={() => onChange([...value, { name: "", email: "", company: "", bio: "", photo: null }])}>{zh ? "添加共同讲者" : "Add co-speaker"}</Button>}
  </fieldset>
}
