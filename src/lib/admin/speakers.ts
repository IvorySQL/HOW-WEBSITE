import type { SupabaseClient } from "@supabase/supabase-js"
import type { Speaker, ProposalReviewStatus } from "../db/schema.ts"

export type SpeakerSession = {
  id: string; title: string; status: ProposalReviewStatus; role: "primary" | "co"; guest: boolean; email: string | null
}
export type AdminSpeaker = Speaker & { source?: "manual" | "cfp"; sessions?: SpeakerSession[] }
type Association = {
  speaker_id: string; session_id: string; position: number; role: "primary" | "co"; contact_email: string | null
  session: { id: string; title: string; status: ProposalReviewStatus; user_id: string | null; withdrawn_at: string | null }
}

export async function loadAdminSpeakers(client: Pick<SupabaseClient, "from">): Promise<AdminSpeaker[]> {
  async function speakers() {
    const rows: AdminSpeaker[] = []
    let cursor: string | undefined
    while (true) {
      let query = client.from("speakers").select("*").order("id").limit(500)
      if (cursor) query = query.gt("id", cursor)
      const result = await query
      if (result.error) throw result.error
      if (!result.data) throw new Error("speaker_load_failed")
      if (!result.data.length) return rows
      const page = result.data as AdminSpeaker[]
      const next = page.at(-1)!.id
      if (!next || (cursor && next <= cursor)) throw new Error("speaker_pagination_failed")
      rows.push(...page); cursor = next
    }
  }
  async function associations() {
    const rows: Association[] = []
    let cursor: Association | undefined
    while (true) {
      let query = client.from("cfp_session_speakers")
        .select("speaker_id,session_id,position,role,contact_email,session:sessions!inner(id,title,status,user_id,withdrawn_at)")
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
    }
  }
  const [rows, links] = await Promise.all([speakers(), associations()])
  const bySpeaker = new Map<string, SpeakerSession[]>()
  for (const link of links) {
    if (!link.session || link.session.withdrawn_at) continue
    const list = bySpeaker.get(link.speaker_id) ?? []
    if (!list.some(item => item.id === link.session.id && item.role === link.role)) list.push({ id: link.session.id, title: link.session.title, status: link.session.status, role: link.role, guest: !link.session.user_id, email: link.contact_email })
    bySpeaker.set(link.speaker_id, list)
  }
  return rows.map(row => ({ ...row, sessions: bySpeaker.get(row.id) ?? [] }))
    .filter(row => row.source !== "cfp" || row.publication_status === "published" || row.sessions.length > 0)
}
