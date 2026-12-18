import type { EmailHistory } from "./shared.ts"

export class EmailDeliveryError extends Error {}
type Checkpoint = (ids: string[], status: EmailHistory["status"], error?: string) => Promise<EmailHistory>

// Checkpoint each 100-email batch. Replays use the immutable saved payload and key.
export async function deliverEmailJob(job: EmailHistory, key: string, checkpoint: Checkpoint, fetcher: typeof fetch = fetch): Promise<EmailHistory> {
  if (job.status === "sent") return job
  let ids = [...job.provider_ids]
  const startOffset = ids.length
  try {
    if (ids.length === job.payload.rows.length) return await checkpoint(ids, "sent")
    for (let offset = ids.length; offset < job.payload.rows.length; offset += 100) {
      if (offset > startOffset) await new Promise(resolve => setTimeout(resolve, 1100))
      const rows = job.payload.rows.slice(offset, offset + 100)
      const response = await fetcher("https://api.resend.com/emails/batch", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `how-notifications/${job.id}/${offset / 100}` },
        body: JSON.stringify(rows.map(row => ({ from: job.payload.from, to: [row.email], subject: row.subject, text: row.text }))),
        signal: AbortSignal.timeout(20000),
      })
      const result = await response.json()
      if (!response.ok) throw new EmailDeliveryError(response.status === 429 ? "EMAIL_RATE_LIMITED" : "EMAIL_PROVIDER_ERROR")
      if (!Array.isArray(result.data) || result.data.length !== rows.length || result.data.some((item: { id?: unknown }) => typeof item?.id !== "string")) {
        throw new EmailDeliveryError("EMAIL_DELIVERY_UNCONFIRMED")
      }
      ids = [...ids, ...result.data.map((item: { id: string }) => item.id)]
      job = await checkpoint(ids, ids.length === job.payload.rows.length ? "sent" : "sending")
    }
    return job
  } catch (cause) {
    // Include acknowledged ids even if the first database checkpoint failed.
    const code = cause instanceof EmailDeliveryError ? cause.message : "EMAIL_DELIVERY_UNCONFIRMED"
    try { await checkpoint(ids, "retryable", code) } catch { /* Existing lease and idempotency keys allow recovery. */ }
    throw new EmailDeliveryError(code)
  }
}
