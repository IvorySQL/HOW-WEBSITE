"use server"

import { createServerSupabase } from "@/lib/supabase/server"
import { EvaluationError, loadEvaluations, saveEvaluation, type EvaluationErrorCode, type EvaluationFilters } from "@/lib/admin/evaluations"

type Result<T> = { ok: true; data: T } | { ok: false; code: EvaluationErrorCode }
async function authorized<T>(run: (client: Awaited<ReturnType<typeof createServerSupabase>>, userId: string) => Promise<T>): Promise<Result<T>> {
  try {
    const client = await createServerSupabase()
    const { data, error } = await client.auth.getUser()
    if (error || !data.user) return { ok: false, code: "forbidden" }
    const profile = await client.from("profiles").select("role").eq("id", data.user.id).single()
    if (profile.error || !["admin", "reviewer"].includes(profile.data?.role)) return { ok: false, code: "forbidden" }
    return { ok: true, data: await run(client, data.user.id) }
  } catch (error) { return { ok: false, code: error instanceof EvaluationError ? error.code : "failed" } }
}
export async function listEvaluations(page: number, filters: Partial<EvaluationFilters> = {}) { return authorized(client => loadEvaluations(client, page, filters)) }
export async function submitEvaluation(input: unknown, expectedUserId: string) {
  return authorized(async (client, userId) => {
    if (userId !== expectedUserId) throw new EvaluationError("forbidden")
    await saveEvaluation(client, input)
    return null
  })
}
