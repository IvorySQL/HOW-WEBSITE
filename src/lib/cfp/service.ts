import { coSpeakersSchema, type CoSpeaker } from "./co-speakers.ts"
import type { SupabaseClient, User } from "@supabase/supabase-js"
import { z } from "zod"
import { cfpDurationOptions, cfpSessionTypes, getCFPState, parseCFPSettings } from "./settings.ts"
import type { CFPPolicy, CFPType } from "./settings.ts"
import type { ProposalReviewStatus } from "../db/schema.ts"
import { isGuestPhoto, maxGuestPhotoTextLength } from "./guest-photo.ts"

export type CFPErrorCode = "login_required" | "email_not_verified" | "invalid_input" | "load_failed" | "operation_failed" | "request_conflict" | "account_changed" | "cfp_closed" | "cfp_options_changed" | "guest_rate_limit" | "proposal_changed"
export class CFPError extends Error {
  code: CFPErrorCode
  constructor(code: CFPErrorCode) { super(code); this.name = "CFPError"; this.code = code }
}

const detailsSchema = z.object({
  language: z.enum(["en","zh"]),
  full_name: z.string().trim().min(1).max(128),
  company: z.string().trim().min(1).max(200),
  position: z.string().trim().min(1).max(200),
  bio: z.string().trim().min(1).max(4000),
  outline: z.string().trim().max(6000).default(""),
  photo_url: z.string().max(2048).url().nullable(),
}).strict()
export type ProposalDetails = z.infer<typeof detailsSchema> & { has_guest_photo?: boolean }

const proposalFields = {
  coSpeakers: coSpeakersSchema.optional().default([]),
  requestId: z.uuid(),
  title: z.string().trim().min(1).max(200),
  abstract: z.string().trim().min(1).max(10000),
  duration: z.number().int().refine(value => [5, 15, 30, 45, 60].includes(value)),
  type: z.enum(cfpSessionTypes),
}
const inputSchema = z.object({
  ...proposalFields,
  expectedUserId: z.uuid(),
  titleZh: z.string().trim().max(200).optional().default(""),
  abstractZh: z.string().trim().max(10000).optional().default(""),
  proposalDetails: detailsSchema.optional(),
}).strict().refine(value => value.proposalDetails ? (
  cfpDurationOptions[value.type].includes(value.duration)
  && !value.titleZh && !value.abstractZh
) : value.type !== "lightning" && value.duration !== 5)

export function parseProposalInput(input: unknown) {
  const parsed = inputSchema.safeParse(input)
  if (!parsed.success) throw new CFPError("invalid_input")
  return parsed.data
}

const guestSchema = z.object({
  ...proposalFields,
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  privacyAccepted: z.literal(true),
  guestPhoto: z.string().max(maxGuestPhotoTextLength).refine(isGuestPhoto).optional(),
  proposalDetails: detailsSchema.extend({ photo_url: z.null() }),
}).strict().refine(value => cfpDurationOptions[value.type].includes(value.duration))

export function parseGuestProposalInput(input: unknown) {
  const parsed = guestSchema.safeParse(input)
  if (!parsed.success) throw new CFPError("invalid_input")
  return parsed.data
}

export async function submitGuestProposal(client: Pick<SupabaseClient, "rpc">, input: unknown) {
  const values = parseGuestProposalInput(input)
  const { data, error } = await client.rpc("submit_guest_cfp", { p_proposal: values })
  if (error?.message === "cfp_closed") throw new CFPError("cfp_closed")
  if (error?.message === "cfp_option_not_allowed") throw new CFPError("cfp_options_changed")
  if (error?.message === "cfp_guest_rate_limit") throw new CFPError("guest_rate_limit")
  if (error?.message === "cfp_guest_conflict") throw new CFPError("request_conflict")
  if (error?.message === "cfp_guest_invalid") throw new CFPError("invalid_input")
  if (error || data !== values.requestId) throw new CFPError("operation_failed")
  return data as string
}

export type Proposal = {
  id: string; title: string; title_zh: string | null; abstract: string; abstract_zh: string | null
  duration: number; type: CFPType
  co_speakers?: CoSpeaker[]
  proposal_details?: ProposalDetails | null
  status: ProposalReviewStatus; admin_feedback: string | null; created_at: string
  updated_at: string; withdrawn_at: string | null
}
export type CFPData = { user: User | null; sessions: Proposal[]; policy: CFPPolicy | null; speaker?: {
  full_name: string; company: string | null; position: string | null; bio: string | null; bio_zh: string | null; avatar_url: string | null
} | null }
export const proposalColumns = "id,user_id,title,title_zh,abstract,abstract_zh,duration,type,status,admin_feedback,created_at,updated_at,withdrawn_at,proposal_details,co_speakers"
const columns = proposalColumns

const managementSchema = z.object({ id: z.uuid(), expectedUserId: z.uuid(), expectedUpdatedAt: z.string().min(1).max(64) })
const editSchema = managementSchema.extend({
  coSpeakers: coSpeakersSchema.optional(),
  title: proposalFields.title, abstract: proposalFields.abstract,
  titleZh: z.string().trim().max(200), abstractZh: z.string().trim().max(10000),
  type: proposalFields.type, duration: proposalFields.duration, outline: z.string().trim().max(6000),
}).strict()

export async function managePendingProposal(client: SupabaseClient, input: unknown, withdraw = false): Promise<Proposal> {
  const parsed = (withdraw ? managementSchema.strict() : editSchema).safeParse(input)
  if (!parsed.success) throw new CFPError("invalid_input")
  const values = parsed.data
  const auth = await client.auth.getUser()
  if (auth.error || !auth.data.user) throw new CFPError("login_required")
  if (auth.data.user.id !== values.expectedUserId) throw new CFPError("account_changed")
  const current = await client.from("sessions").select(columns).eq("id", values.id).eq("user_id", values.expectedUserId).maybeSingle()
  if (current.error) throw new CFPError("operation_failed")
  const row = current.data as Proposal | null
  if (withdraw && row?.withdrawn_at) return row
  if (!row || row.status !== "pending" || row.withdrawn_at || row.updated_at !== values.expectedUpdatedAt) throw new CFPError("proposal_changed")
  let patch: Record<string, unknown>
  if (withdraw) patch = { withdrawn_at: new Date().toISOString() }
  else {
    const edit = editSchema.parse(input)
    if (!cfpDurationOptions[edit.type].includes(edit.duration) && !(row.proposal_details == null && edit.type === row.type && edit.duration === row.duration)) throw new CFPError("invalid_input")
    patch = { title: edit.title, abstract: edit.abstract, title_zh: edit.titleZh || null, abstract_zh: edit.abstractZh || null,
      type: edit.type, duration: edit.duration,
      ...(edit.coSpeakers ? { co_speakers: edit.coSpeakers } : {}),
      ...(row.proposal_details ? { proposal_details: { ...row.proposal_details, outline: edit.outline } } : {}),
    }
  }
  const saved = await client.from("sessions").update(patch).eq("id", values.id).eq("user_id", values.expectedUserId)
    .eq("status", "pending").is("withdrawn_at", null).eq("updated_at", values.expectedUpdatedAt).select(columns).maybeSingle()
  if (!saved.error && saved.data?.id === values.id) return saved.data as Proposal
  if (saved.error && saved.error.message !== "cfp_not_editable") throw new CFPError("operation_failed")
  throw new CFPError("proposal_changed")
}

async function readPolicy(client: SupabaseClient): Promise<CFPPolicy> {
  const result = await client.from("site_settings_releases").select("payload").eq("is_current", true).maybeSingle()
  if (result.error || !result.data?.payload) throw new Error("settings_unavailable")
  return parseCFPSettings(result.data.payload)
}

export async function loadCFPData(client: SupabaseClient): Promise<CFPData> {
  try {
    const { data: { user }, error } = await client.auth.getUser()
    if (error && error.name !== "AuthSessionMissingError") throw new CFPError("load_failed")
    if (!user) return { user: null, sessions: [], policy: await readPolicy(client) }
    const [policy, sessions, profile] = await Promise.all([
      readPolicy(client),
      client.from("sessions").select(columns).eq("user_id", user.id).order("created_at", { ascending: false }),
      client.from("profiles").select("full_name,company,position,bio,bio_zh,avatar_url").eq("id", user.id).single(),
    ])
    if (sessions.error || !sessions.data || profile.error || !profile.data) throw new CFPError("load_failed")
    return { user, sessions: sessions.data, policy, speaker: profile.data }
  } catch { throw new CFPError("load_failed") }
}

export async function submitProposal(client: SupabaseClient, input: unknown, requireDetails = false): Promise<Proposal> {
  const { data: { user }, error: authError } = await client.auth.getUser()
  if (authError || !user) throw new CFPError("login_required")
  if (!user.email_confirmed_at) throw new CFPError("email_not_verified")
  const values = parseProposalInput(input)
  if (values.expectedUserId !== user.id) throw new CFPError("account_changed")
  if (values.proposalDetails?.photo_url && !ownedProposalPhoto(values.proposalDetails.photo_url,user.id)) throw new CFPError("invalid_input")
  const fields = { user_id: user.id, title: values.title, title_zh: values.titleZh || null,
    abstract: values.abstract, abstract_zh: values.abstractZh || null, duration: values.duration, type: values.type }
  async function existingProposal() {
    const result = await client.from("sessions").select(columns).eq("id", values.requestId).eq("user_id", fields.user_id).maybeSingle()
    if (result.error) throw new CFPError("operation_failed")
    if (!result.data) return null
    const row = result.data as unknown as Proposal & { user_id: string }
    if (row.id !== values.requestId || (Object.keys(fields) as (keyof typeof fields)[]).some(key => row[key] !== fields[key])) throw new CFPError("request_conflict")
    if (JSON.stringify(coSpeakersSchema.parse(row.co_speakers ?? [])) !== JSON.stringify(values.coSpeakers)) throw new CFPError("request_conflict")
    const details = values.proposalDetails
    if (details && (!row.proposal_details || (Object.keys(details) as (keyof typeof details)[]).some(key => row.proposal_details?.[key] !== details[key]))) throw new CFPError("request_conflict")
    return row as Proposal
  }
  const existing = await existingProposal()
  if (existing) return existing
  if (requireDetails && !values.proposalDetails) throw new CFPError("invalid_input")
  let policy: CFPPolicy
  try { policy = await readPolicy(client) } catch { throw new CFPError("operation_failed") }
  if (getCFPState(policy) !== "open") throw new CFPError("cfp_closed")
  if (!policy.sessionTypes.includes(values.type) || (!values.proposalDetails && !policy.durations.includes(values.duration as 15 | 30 | 45 | 60))) throw new CFPError("cfp_options_changed")
  const { data, error } = await client.from("sessions").insert({
    id: values.requestId, ...fields, co_speakers: values.coSpeakers, status: "pending", publication_status: "draft",
    ...(values.proposalDetails ? { proposal_details:values.proposalDetails } : {}),
  }).select(columns).single()
  // A write can commit before its response is lost. Recover only this owner's matching request.
  if (error) {
    const recovered = await existingProposal()
    if (recovered) return recovered
    if (error.message === "cfp_closed") throw new CFPError("cfp_closed")
    if (error.message === "cfp_option_not_allowed") throw new CFPError("cfp_options_changed")
    throw new CFPError("operation_failed")
  }
  if (!data?.id || data.id !== values.requestId) throw new CFPError("operation_failed")
  return data as Proposal
}

export function ownedProposalPhoto(value: string, userId: string) {
  try {
    const url = new URL(value)
    const expected = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!)
    const prefix = `/storage/v1/object/public/conference-media/avatars/${userId}/`
    return url.origin === expected.origin && !url.username && !url.password && !url.search && !url.hash
      && url.pathname.startsWith(prefix) && /^[a-zA-Z0-9._-]+$/.test(url.pathname.slice(prefix.length))
  } catch { return false }
}

export async function uploadProposalPhoto(client: SupabaseClient, userId: string, file: File) {
  const extension = ({ "image/jpeg":"jpg","image/png":"png","image/webp":"webp" })[file.type]
  if (!extension || file.size > 5 * 1024 * 1024 || !file.size) throw new CFPError("invalid_input")
  const { data: { user } } = await client.auth.getUser()
  if (user?.id !== userId || !user.email_confirmed_at) throw new CFPError("account_changed")
  const bucket = client.storage.from("conference-media")
  const path = `avatars/${userId}/cfp-${crypto.randomUUID()}.${extension}`
  if ((await bucket.upload(path,file,{contentType:file.type})).error) throw new CFPError("operation_failed")
  return bucket.getPublicUrl(path).data.publicUrl
}
