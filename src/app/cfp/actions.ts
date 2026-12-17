"use server"

import { createServerSupabase } from "@/lib/supabase/server"
import { CFPError, managePendingProposal, submitGuestProposal, submitProposal } from "@/lib/cfp/service"
import type { CFPErrorCode, Proposal } from "@/lib/cfp/service"

export async function submitCFP(input: unknown): Promise<{ success: true; data: Proposal } | { success: false; code: CFPErrorCode }> {
  try { return { success: true, data: await submitProposal(await createServerSupabase(), input, true) } }
  catch (error) { return { success: false, code: error instanceof CFPError ? error.code : "operation_failed" } }
}

export async function submitGuestCFP(input: unknown): Promise<{ success: true; id: string } | { success: false; code: CFPErrorCode }> {
  try { return { success: true, id: await submitGuestProposal(await createServerSupabase(), input) } }
  catch (error) { return { success: false, code: error instanceof CFPError ? error.code : "operation_failed" } }
}

export async function manageCFP(input: unknown, withdraw: boolean): Promise<{ success: true; data: Proposal } | { success: false; code: CFPErrorCode }> {
  try { return { success: true, data: await managePendingProposal(await createServerSupabase(), input, withdraw === true) } }
  catch (error) { return { success: false, code: error instanceof CFPError ? error.code : "operation_failed" } }
}
