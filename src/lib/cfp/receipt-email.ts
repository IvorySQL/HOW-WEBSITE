import type { SupabaseClient } from "@supabase/supabase-js"
import { z } from "zod"
import type { parseGuestProposalInput } from "./service.ts"

const receiptSchema = z.object({ id: z.uuid(), name: z.string().min(1), title: z.string().min(1), email: z.email() })
type GuestReceipt = z.infer<typeof receiptSchema>
export class GuestReceiptEmailError extends Error {}

export function guestReceiptMessage(receipt: GuestReceipt) {
  return {
    subject: "HOW 2027 — CFP submission received",
    text: `Hi ${receipt.name},

We have received your session, “${receipt.title}”, and it is pending review. We will notify you when a decision is available.

To view or edit your session, please sign in to your profile: https://ivorysql.io/profile
with ${receipt.email}.

Thank you for the submission!

The HOW 2027 team.`,
  }
}

export async function sendGuestReceipt(
  client: Pick<SupabaseClient, "rpc">,
  values: ReturnType<typeof parseGuestProposalInput>,
  config: { apiKey?: string; from?: string },
  fetcher: typeof fetch = fetch,
  pause: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 1100)),
): Promise<"sent" | "skipped"> {
  const from = config.from?.trim()
  if (!config.apiKey || !from || /[\r\n]/.test(from)) throw new GuestReceiptEmailError("not_configured")
  const { data, error } = await client.rpc("read_guest_cfp_receipt", { p_proposal: values })
  if (error) throw new GuestReceiptEmailError("receipt_lookup_failed")
  if (data === null) return "skipped"
  const parsed = receiptSchema.safeParse(data)
  if (!parsed.success || parsed.data.id !== values.requestId) throw new GuestReceiptEmailError("receipt_lookup_failed")
  const receipt = parsed.data
  const body = JSON.stringify({ from, to: [receipt.email], ...guestReceiptMessage(receipt) })
  // Stable payload/key across automatic retries, double-clicks, and lost responses.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await pause()
    let response: Response
    try {
      response = await fetcher("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json", "Idempotency-Key": `how-cfp-receipt/${receipt.id}` },
        body,
        signal: AbortSignal.timeout(8000),
      })
    } catch {
      if (attempt < 2) continue
      throw new GuestReceiptEmailError("delivery_unconfirmed")
    }
    if (!response.ok) {
      if ((response.status === 429 || response.status >= 500 || response.status === 409) && attempt < 2) continue
      throw new GuestReceiptEmailError("provider_rejected")
    }
    try {
      const result = await response.json()
      if (typeof result?.id === "string" && result.id) return "sent"
    } catch { /* Retry an unreadable response with the same key. */ }
  }
  throw new GuestReceiptEmailError("delivery_unconfirmed")
}
