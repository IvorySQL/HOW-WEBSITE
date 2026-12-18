import { createHash } from "node:crypto"
import { z } from "zod"
import { requireAdmin, AdminAuthorizationError } from "@/lib/auth/require-admin"
import { createServerSupabase } from "@/lib/supabase/server"
import { loadAdminProposals } from "@/lib/admin/proposals"
import { siteOrigin } from "@/lib/seo/metadata"
import { isSameOriginMutation } from "@/lib/auth/request-origin"
import { emailDraftSchema, emailFilterSchema, sessionRecipients, renderEmails } from "@/lib/email-notifications/shared"
import type { EmailHistory, EmailPayload } from "@/lib/email-notifications/shared"
import { deliverEmailJob, EmailDeliveryError } from "@/lib/email-notifications/delivery"

export const maxDuration = 300
const headers = { "Cache-Control": "private, no-store" }
const respond = (data: unknown, status = 200) => Response.json(data, { status, headers })
const postSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview"), draft: emailDraftSchema }).strict(),
  z.object({ action: z.literal("send"), draft: emailDraftSchema, token: z.string().length(64), requestId: z.uuid() }).strict(),
  z.object({ action: z.literal("retry"), requestId: z.uuid() }).strict(),
])
function sender() {
  const from = process.env.RESEND_FROM_EMAIL?.trim()
  if (!process.env.RESEND_API_KEY || !from || /[\r\n]/.test(from)) throw new Error("EMAIL_NOT_CONFIGURED")
  return from
}
function failure(error: unknown) {
  if (error instanceof AdminAuthorizationError) return respond({ error: "EMAIL_FORBIDDEN" }, 403)
  if (error instanceof z.ZodError || error instanceof SyntaxError) return respond({ error: "EMAIL_INVALID_REQUEST" }, 400)
  const message = error instanceof Error ? error.message : ""
  const safe = ["EMAIL_NOT_CONFIGURED", "EMAIL_RECIPIENTS_CHANGED", "EMAIL_UNKNOWN_PLACEHOLDER", "EMAIL_SUBJECT_TOO_LONG", "EMAIL_PREVIEW_CHANGED", "EMAIL_RETRY_EXPIRED", "EMAIL_BUSY", "EMAIL_NOT_FOUND", "EMAIL_REQUEST_CHANGED"]
  if (error instanceof EmailDeliveryError) return respond({ error: error.message }, 502)
  return respond({ error: safe.includes(message) ? message : "EMAIL_REQUEST_FAILED" }, message === "EMAIL_NOT_CONFIGURED" ? 503 : 409)
}

export async function GET(request: Request) {
  try {
    await requireAdmin()
    const client = await createServerSupabase()
    const params = new URL(request.url).searchParams
    if (params.get("view") === "history") {
      const { data, error } = await client.rpc("email_notification_history")
      if (error) throw new Error(error.message)
      return respond({ rows: data })
    }
    const filter = emailFilterSchema.parse({ audience: params.get("audience") || "all", query: params.get("query") || "" })
    const rows = sessionRecipients(await loadAdminProposals(client), filter, siteOrigin())
    return respond({ rows, configured: !!(process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL) })
  } catch (error) { return failure(error) }
}

export async function POST(request: Request) {
  try {
    // Reject cross-site cookie-authenticated mutations before doing any work.
    if (!isSameOriginMutation(request, process.env.SITE_URL)) return respond({ error: "EMAIL_ORIGIN_FORBIDDEN" }, 403)
    await requireAdmin()
    if (Number(request.headers.get("content-length")) > 150000) return respond({ error: "EMAIL_INVALID_REQUEST" }, 413)
    const raw = await request.text()
    if (raw.length > 150000) return respond({ error: "EMAIL_INVALID_REQUEST" }, 413)
    const input = postSchema.parse(JSON.parse(raw))
    const from = sender()
    const client = await createServerSupabase()
    let payload: EmailPayload | undefined
    if (input.action !== "retry") {
      const rows = renderEmails(input.draft, sessionRecipients(await loadAdminProposals(client), input.draft.filter, siteOrigin()))
      payload = { from, filter: input.draft.filter, subject: input.draft.subject, body: input.draft.body, rows }
      const token = createHash("sha256").update(JSON.stringify(payload)).digest("hex")
      if (input.action === "preview") return respond({ rows, from, token })
      if (input.token !== token) throw new Error("EMAIL_PREVIEW_CHANGED")
    }
    const { data, error } = await client.rpc("email_notification_claim", { p_id: input.requestId, p_payload: payload ?? null })
    if (error) throw new Error(error.message)
    const result = await deliverEmailJob(data as EmailHistory, process.env.RESEND_API_KEY!, async (ids, status, message) => {
      const saved = await client.rpc("email_notification_checkpoint", { p_id: input.requestId, p_claim: data.claim_token, p_ids: ids, p_status: status, p_error: message ?? null })
      if (saved.error) throw new Error(saved.error.message)
      return saved.data as EmailHistory
    })
    return respond({ id: result.id, count: result.provider_ids.length, status: result.status })
  } catch (error) { return failure(error) }
}
