"use server"

import { createServerSupabase } from "@/lib/supabase/server"
import { CFPError, managePendingProposal, parseGuestProposalInput, submitGuestProposal, submitProposal } from "@/lib/cfp/service"
import { GuestReceiptEmailError, sendGuestReceipt } from "@/lib/cfp/receipt-email"
import type { CFPErrorCode, Proposal } from "@/lib/cfp/service"

export async function submitCFP(input: unknown): Promise<{ success: true; data: Proposal } | { success: false; code: CFPErrorCode }> {
  try { return { success: true, data: await submitProposal(await createServerSupabase(), input, true) } }
  catch (error) { return { success: false, code: error instanceof CFPError ? error.code : "operation_failed" } }
}

export async function submitGuestCFP(input: unknown): Promise<{ success: true; id: string; receiptEmail: "sent" | "skipped" | "unavailable" } | { success: false; code: CFPErrorCode }> {
  try {
    const values = parseGuestProposalInput(input)
    const client = await createServerSupabase()
    const id = await submitGuestProposal(client, values)
    let receiptEmail: "sent" | "skipped" | "unavailable" = "unavailable"
    try {
      receiptEmail = await sendGuestReceipt(client, values, { apiKey: process.env.RESEND_API_KEY, from: process.env.RESEND_FROM_EMAIL })
    } catch (error) {
      // A mail failure must not turn a saved proposal into a failed submission.
      console.error("guest_cfp_receipt_failed", { proposalId: id, code: error instanceof GuestReceiptEmailError ? error.message : "unexpected_error" })
    }
    return { success: true, id, receiptEmail }
  }
  catch (error) { return { success: false, code: error instanceof CFPError ? error.code : "operation_failed" } }
}

export async function manageCFP(input: unknown, withdraw: boolean): Promise<{ success: true; data: Proposal } | { success: false; code: CFPErrorCode }> {
  try { return { success: true, data: await managePendingProposal(await createServerSupabase(), input, withdraw === true) } }
  catch (error) { return { success: false, code: error instanceof CFPError ? error.code : "operation_failed" } }
}
