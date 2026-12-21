import type { SupabaseClient } from "@supabase/supabase-js"
import type { Speaker, ProposalReviewStatus } from "../db/schema.ts"
import { loadEvaluationScores, type EvaluationScore } from "./evaluations.ts"

export type SpeakerSession = {
  id: string; title: string; status: ProposalReviewStatus; role: "primary" | "co"; guest: boolean; email: string | null
  evaluation_score?: EvaluationScore
}
export type AdminSpeaker = Speaker & {
  source?: "manual" | "cfp"; sessions?: SpeakerSession[]; registered?: boolean; otherRecords?: AdminSpeaker[]
}
type Association = {
  speaker_id: string; session_id: string; position: number; role: "primary" | "co"; contact_email: string | null
  session: { id: string; title: string; status: ProposalReviewStatus; user_id: string | null; withdrawn_at: string | null }
}

export async function loadAdminSpeakers(client: Pick<SupabaseClient, "from" | "rpc">): Promise<AdminSpeaker[]> {
  async function speakers() {
    const rows: AdminSpeaker[] = []
    let cursor: string | undefined
    while (true) {
      let query = client.from("speakers").select("*", { count: "exact" }).order("id").limit(500)
      if (cursor) query = query.gt("id", cursor)
      const result = await query
      if (result.error) throw result.error
      if (!result.data) throw new Error("speaker_load_failed")
      if (!result.data.length) return rows
      const page = result.data as AdminSpeaker[]
      const next = page.at(-1)!.id
      if (!next || (cursor && next <= cursor)) throw new Error("speaker_pagination_failed")
      rows.push(...page); cursor = next
      // Count covers the remaining keyset range, including any server row cap.
      if (result.count !== null && page.length >= result.count) return rows
    }
  }
  async function associations() {
    const rows: Association[] = []
    let cursor: Association | undefined
    while (true) {
      let query = client.from("cfp_session_speakers")
        .select("speaker_id,session_id,position,role,contact_email,session:sessions!inner(id,title,status,user_id,withdrawn_at)", { count: "exact" })
        .is("session.withdrawn_at", null).order("session_id").order("position").limit(1000)
      if (cursor) query = query.or(`session_id.gt.${cursor.session_id},and(session_id.eq.${cursor.session_id},position.gt.${cursor.position})`)
      const result = await query
      if (result.error) throw result.error
      if (!result.data) throw new Error("speaker_sessions_load_failed")
      if (!result.data.length) return rows
      const page = result.data as unknown as Association[]
      const next = page.at(-1)!
      if (!next.session_id || (cursor && (next.session_id < cursor.session_id || (next.session_id === cursor.session_id && next.position <= cursor.position)))) throw new Error("speaker_pagination_failed")
      rows.push(...page); cursor = next
      // Count covers the remaining keyset range, including any server row cap.
      if (result.count !== null && page.length >= result.count) return rows
    }
  }
  async function speakersWithAccounts() {
    const rows = await speakers()
    const accounts = new Map<string, string>()
    for (let offset = 0; offset < rows.length; offset += 500) {
      const { data, error } = await client.rpc("admin_speaker_accounts", { p_speaker_ids: rows.slice(offset, offset + 500).map(row => row.id) })
      if (error) throw error
      if (!data) throw new Error("speaker_accounts_load_failed")
      for (const item of data as { speaker_id: string; registered_profile_id: string | null }[]) {
        if (item.registered_profile_id) accounts.set(item.speaker_id, item.registered_profile_id)
      }
    }
    return { rows, accounts }
  }
  // Identity resolution need not wait for all proposal associations to arrive.
  const [{ rows, accounts }, links] = await Promise.all([speakersWithAccounts(), associations()])
  const sessionIds = [...new Set(links.flatMap(link => link.session && !link.session.withdrawn_at ? [link.session.id] : []))]
  const scores = new Map<string, EvaluationScore>()
  for (let offset = 0; offset < sessionIds.length; offset += 1000) {
    const batch = await loadEvaluationScores(client, sessionIds.slice(offset, offset + 1000))
    for (const [id, score] of batch) scores.set(id, score)
  }
  const bySpeaker = new Map<string, SpeakerSession[]>()
  for (const link of links) {
    if (!link.session || link.session.withdrawn_at) continue
    const list = bySpeaker.get(link.speaker_id) ?? []
    if (!list.some(item => item.id === link.session.id && item.role === link.role)) list.push({ id: link.session.id, title: link.session.title, status: link.session.status, role: link.role, guest: !link.session.user_id, email: link.contact_email, evaluation_score: scores.get(link.session.id) })
    bySpeaker.set(link.speaker_id, list)
  }
  const groups = new Map<string, AdminSpeaker[]>()
  for (const row of rows) {
    const account = accounts.get(row.id)
    const key = account ? `account:${account}` : `speaker:${row.id}`
    const group = groups.get(key) ?? []
    group.push({ ...row, registered: !!account, sessions: bySpeaker.get(row.id) ?? [] })
    groups.set(key, group)
  }
  return [...groups.values()].flatMap(group => {
    if (!group.some(row => row.source !== "cfp" || row.publication_status === "published" || row.sessions!.length)) return []
    // The account profile is authoritative; guest details never overwrite it.
    group.sort((a, b) => Number(!!b.profile_id) - Number(!!a.profile_id)
      || Number(b.publication_status === "published") - Number(a.publication_status === "published")
      || a.id.localeCompare(b.id))
    const [canonical, ...otherRecords] = group
    const sessions = [...new Map(group.flatMap(row => row.sessions!).map(link => [`${link.id}:${link.role}`, link])).values()]
    return [{ ...canonical, sessions, otherRecords }]
  })
}
