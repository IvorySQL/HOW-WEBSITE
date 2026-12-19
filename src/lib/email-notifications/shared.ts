import { z } from "zod"
import type { AdminProposal } from "../admin/proposals.ts"

export const emailAudiences = ["all", "approved", "confirmed", "waitlisted", "rejected", "pending"] as const
export type EmailAudience = typeof emailAudiences[number]
export const emailAudienceLabels: Record<EmailAudience, [string, string]> = {
  all: ["所有议题", "All sessions"], approved: ["已录取", "Accepted"], confirmed: ["已确认出席", "Confirmed"],
  waitlisted: ["候补", "Waitlisted"], rejected: ["未录取", "Rejected / declined"], pending: ["待审核", "Pending review"],
}
export const emailFilterSchema = z.object({ audience: z.enum(emailAudiences), query: z.string().trim().max(200).default("") }).strict()
export type EmailFilter = z.infer<typeof emailFilterSchema>
export const emailDraftSchema = z.object({
  filter: emailFilterSchema,
  ids: z.array(z.string().max(100)).min(1).max(1000).refine(ids => new Set(ids).size === ids.length),
  subject: z.string().trim().min(1).max(160).refine(s => !/[\r\n]/.test(s)),
  body: z.string().trim().min(1).max(5000),
}).strict()
export type EmailDraft = z.infer<typeof emailDraftSchema>
export type EmailRecipient = {
  id: string; sessionId: string; title: string; status: Exclude<EmailAudience, "all">;
  name: string; email: string | null; role: "primary" | "co" | "guest"; profile: string; photoUrl?: string | null
}
export type RenderedEmail = EmailRecipient & { subject: string; text: string }
export type EmailPreview = { token: string; from: string; rows: RenderedEmail[] }
export type EmailPayload = { from: string; filter: EmailFilter; subject: string; body: string; rows: RenderedEmail[] }
export type EmailHistory = {
  id: string; created_at: string; updated_at: string; status: "sending" | "sent" | "retryable";
  payload: EmailPayload; provider_ids: string[]; error: string | null; claim_token?: string
}

// A row is a role within a session, never an email-address-wide deduplication.
export function sessionRecipients(proposals: readonly AdminProposal[], filter: EmailFilter, origin: string): EmailRecipient[] {
  const query = filter.query.toLowerCase()
  const profile = new URL("/profile", origin).href
  return proposals.flatMap(session => {
    if (filter.audience !== "all" && session.status !== filter.audience) return []
    const base = { sessionId: session.id, title: session.title, status: session.status, profile }
    const primary: EmailRecipient = {
      ...base, id: `${session.id}:0`,
      photoUrl: session.primary_speaker?.avatar_url || session.proposal_details?.photo_url || session.profiles?.avatar_url
        || (session.proposal_details?.has_guest_photo ? `/api/admin/proposals/${encodeURIComponent(session.id)}/photo` : null),
      name: session.proposal_details?.full_name || session.profiles?.full_name || session.primary_speaker?.name || "",
      email: session.user_id ? session.account_email ?? null : session.guest_email ?? null, role: session.user_id ? "primary" : "guest",
    }
    return [primary, ...(session.co_speakers ?? []).map((speaker, i): EmailRecipient => ({
      ...base, id: `${session.id}:${i + 1}`, name: speaker.name, email: speaker.email, role: "co",
      photoUrl: speaker.photo ? `data:image/jpeg;base64,${speaker.photo}` : null,
    }))].map(row => ({ ...row, email: row.email && z.email().safeParse(row.email.trim()).success ? row.email.trim() : null }))
      .filter(row => !query || [row.title, session.title_zh, row.name, row.email].some(value => value?.toLowerCase().includes(query)))
  }).sort((a, b) => a.sessionId.localeCompare(b.sessionId) || a.id.localeCompare(b.id))
}

export function renderTemplate(template: string, recipient: EmailRecipient): string {
  const unknown = [...template.matchAll(/\{([a-zA-Z_]+)\}/g)].find(match => !["title", "email", "name", "profile"].includes(match[1]))
  if (unknown) throw new Error("EMAIL_UNKNOWN_PLACEHOLDER")
  // One pass: recipient content containing braces must remain literal.
  return template.replace(/\{(title|email|name|profile)\}/g, (_, key: "title" | "email" | "name" | "profile") => recipient[key] || "")
}

export function renderEmails(draft: EmailDraft, available: EmailRecipient[]): RenderedEmail[] {
  const ids = new Set(draft.ids)
  const rows = available.filter(row => ids.has(row.id))
  if (rows.length !== ids.size || rows.some(row => !row.email)) throw new Error("EMAIL_RECIPIENTS_CHANGED")
  return rows.map(row => {
    const subject = renderTemplate(draft.subject, row).replace(/[\r\n]+/g, " ")
    if (subject.length > 998) throw new Error("EMAIL_SUBJECT_TOO_LONG")
    // Photos are presentation-only: do not persist image data or invalidate email previews when a photo changes.
    const { photoUrl, ...recipient } = row
    void photoUrl
    return { ...recipient, subject, text: renderTemplate(draft.body, row) }
  })
}

export function emailTemplate(audience: EmailAudience, zh: boolean) {
  const statements: Record<EmailAudience, [string, string]> = {
    all: ["我们想与您分享 HOW 2027 议题「{title}」的最新安排。", 'We are writing with an update about your HOW 2027 session, “{title}”.'],
    approved: ["恭喜！您的议题「{title}」已被 HOW 2027 录取。请登录个人中心确认出席并查看后续安排。", 'Congratulations! Your session, “{title}”, has been accepted for HOW 2027. Please sign in to your profile to confirm attendance and review the next steps.'],
    confirmed: ["您已确认出席 HOW 2027，议题为「{title}」。感谢您的参与，请检查个人资料并留意后续安排。", 'Your participation in HOW 2027 for “{title}” is confirmed. Thank you for joining us. Please review your profile and look out for further arrangements.'],
    waitlisted: ["感谢提交议题「{title}」。您的议题目前已列为候补，尚未安排场次。如有空位，我们将另行通知。", 'Thank you for submitting “{title}”. Your session is on the waitlist and does not have a session slot yet. We will contact you if a place becomes available.'],
    rejected: ["感谢您提交议题「{title}」。很遗憾，本次未能录取该议题。感谢您的时间与支持，希望未来仍有机会交流。", 'Thank you for submitting “{title}”. We are sorry that we are unable to accept this session for HOW 2027. We appreciate your time and support and hope to connect at a future event.'],
    pending: ["我们已收到您的议题「{title}」，目前正在审核中。审核完成后将通知您。", 'We have received your session, “{title}”, and it is pending review. We will notify you when a decision is available.'],
  }
  return {
    subject: zh ? `HOW 2027 · ${emailAudienceLabels[audience][0]} · {title}` : `HOW 2027 · ${emailAudienceLabels[audience][1]} · {title}`,
    body: zh ? `您好，{name}：\n\n${statements[audience][0]}\n\n个人中心：{profile}\n请使用 {email} 登录。如尚无账号，可先注册；共同讲者请与主讲者协调议题事项。\n\nHOW 2027 组委会`
      : `Hi {name},\n\n${statements[audience][1]}\n\nYour profile: {profile}\nSign in with {email}, or register if you do not yet have an account. Co-speakers should coordinate session details with the primary speaker.\n\nThe HOW 2027 team`,
  }
}
