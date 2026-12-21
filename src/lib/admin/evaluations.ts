import type { SupabaseClient } from "@supabase/supabase-js"
import { z } from "zod"

export const evaluationFilters = z.object({
  reviewStatus: z.enum(["all", "unreviewed"]).default("all"),
  type: z.enum(["all", "talk", "workshop", "panel", "lightning"]).default("all"),
  duration: z.union([z.literal(5), z.literal(15), z.literal(30), z.literal(45), z.literal(60)]).nullable().default(null),
}).strict()
export type EvaluationFilters = z.infer<typeof evaluationFilters>

export const evaluationInput = z.object({
  sessionId: z.uuid(), rating: z.number().int().min(1).max(5).nullable(),
  comment: z.string().trim().max(5000),
}).strict().refine(value => value.rating !== null || value.comment.length > 0)
export const evaluationScore = z.object({
  average: z.number().min(1).max(5).nullable(), ratings: z.number().int().nonnegative(), evaluations: z.number().int().nonnegative(),
})
const review = z.object({ reviewerId: z.uuid(), reviewerName: z.string(), rating: z.number().int().min(1).max(5).nullable(), comment: z.string(), updatedAt: z.string() })
const proposal = evaluationScore.extend({
  id: z.uuid(), title: z.string(), titleZh: z.string().nullable(), abstract: z.string(), abstractZh: z.string().nullable(),
  duration: z.number(), type: z.string(), outline: z.string().nullable(), speaker: z.string(), bio: z.string().nullable(), reviews: z.array(review),
})
const workspace = z.object({ proposals: z.array(proposal), total: z.number().int().nonnegative(), page: z.number().int().positive(), pageSize: z.literal(20), currentUserId: z.uuid() })
export type EvaluationScore = z.infer<typeof evaluationScore>
export type EvaluationProposal = z.infer<typeof proposal>
export type EvaluationWorkspace = z.infer<typeof workspace>
export type EvaluationErrorCode = "forbidden" | "invalid" | "not_pending" | "failed"
export class EvaluationError extends Error {
  code: EvaluationErrorCode
  constructor(code: EvaluationErrorCode) { super(code); this.code = code }
}
function checkError(error: { message?: string } | null) {
  if (!error) return
  const codes: Record<string, EvaluationErrorCode> = { EVALUATION_FORBIDDEN: "forbidden", EVALUATION_INVALID: "invalid", EVALUATION_NOT_PENDING: "not_pending" }
  throw new EvaluationError(codes[error.message ?? ""] ?? "failed")
}
export async function loadEvaluations(client: Pick<SupabaseClient, "rpc">, page: number, filters: Partial<EvaluationFilters> = {}) {
  const parsedFilters = evaluationFilters.safeParse(filters)
  if (!parsedFilters.success) throw new EvaluationError("invalid")
  if (!Number.isInteger(page) || page < 1 || page > 100000) throw new EvaluationError("invalid")
  const result = await client.rpc("list_proposal_evaluations", { p_page: page, p_review_status: parsedFilters.data.reviewStatus, p_type: parsedFilters.data.type, p_duration: parsedFilters.data.duration })
  checkError(result.error)
  const parsed = workspace.safeParse(result.data)
  if (!parsed.success) throw new EvaluationError("failed")
  return parsed.data
}
export async function saveEvaluation(client: Pick<SupabaseClient, "rpc">, input: unknown) {
  const parsed = evaluationInput.safeParse(input)
  if (!parsed.success) throw new EvaluationError("invalid")
  const { sessionId, rating, comment } = parsed.data
  const result = await client.rpc("save_proposal_evaluation", { p_session_id: sessionId, p_rating: rating, p_comment: comment })
  checkError(result.error)
}
export async function loadEvaluationScores(client: Pick<SupabaseClient, "rpc">, ids: string[]) {
  const result = await client.rpc("proposal_evaluation_scores", { p_session_ids: ids })
  checkError(result.error)
  const parsed = z.array(evaluationScore.extend({ session_id: z.uuid() })).safeParse(result.data)
  if (!parsed.success) throw new EvaluationError("failed")
  return new Map(parsed.data.map(row => [row.session_id, row]))
}
