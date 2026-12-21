import { loadEvaluationScores, type EvaluationScore } from "./evaluations.ts"
import type { CoSpeaker } from "../cfp/co-speakers.ts"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { ProposalDetails } from "../cfp/service.ts"
import type { ProposalReviewStatus } from "../db/schema.ts"
import { cfp, type Locale } from "../i18n/translations.ts"
import { topicLabels, topicTypes } from "../notifications.ts"

export type AdminProposal = {
  id: string; user_id: string | null; title: string; title_zh: string | null; abstract: string; abstract_zh: string | null
  duration: number; type: string; status: ProposalReviewStatus; admin_feedback: string | null; slides_url: string | null
  video_url: string | null; created_at: string; updated_at?: string
  speaker_id?: string | null; publication_status?: "draft" | "published"; published_at?: string | null
  primary_speaker?: { id: string; name: string; avatar_url?: string | null; publication_status: "draft" | "published" } | null
  profiles?: { full_name: string; avatar_url?: string | null; company: string | null } | null
  proposal_details?: ProposalDetails | null
  co_speakers?: CoSpeaker[]
  guest_email?: string | null
  evaluation_score?: EvaluationScore
  account_email?: string | null
}

export async function loadAdminProposals(client: Pick<SupabaseClient, "from" | "rpc">): Promise<AdminProposal[]> {
  const rows: AdminProposal[] = []
  const seen = new Set<string>()
  let boundary: string | undefined
  let cursor: Pick<AdminProposal, "created_at" | "id"> | undefined
  while (true) {
    let query = client.from("sessions")
      .select("*, profiles!sessions_user_id_fkey(full_name, company, avatar_url),cfp_session_speakers(position,speaker:speakers(id,name,avatar_url,publication_status))").is("withdrawn_at", null)
      .order("created_at", { ascending: false }).order("id").limit(1000)
    if (boundary) query = query.lte("created_at", boundary)
    if (cursor) query = query.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.gt.${cursor.id})`)
    const { data, error } = await query
    if (error) throw error
    if (!data) throw new Error("proposal_load_failed")
    if (!data.length) return rows

    // Preserve PostgreSQL timestamp precision when advancing the cursor.
    const page = data as unknown as (AdminProposal & { cfp_session_speakers?: { position: number; speaker: AdminProposal["primary_speaker"] }[] })[]
    const owners = [...new Set(page.flatMap(row => row.user_id ? [row.user_id] : []))]
    const emails = new Map<string, string | null>()
    if (owners.length) {
      const result = await client.rpc("admin_proposal_account_emails", { p_user_ids: owners })
      if (result.error || !Array.isArray(result.data)) throw new Error("proposal_email_load_failed")
      for (const account of result.data) {
        if (typeof account.user_id !== "string" || (account.email !== null && typeof account.email !== "string")) throw new Error("proposal_email_load_failed")
        emails.set(account.user_id, account.email)
      }
    }
    const scores = await loadEvaluationScores(client, page.map(row => row.id))
    boundary ??= page[0].created_at
    for (const row of page) {
      if (!row.id || !row.created_at || seen.has(row.id)) throw new Error("proposal_pagination_failed")
      seen.add(row.id)
      const { cfp_session_speakers: associations, ...proposal } = row
      rows.push({ ...proposal, evaluation_score: scores.get(row.id), primary_speaker: associations?.find(link => link.position === 0)?.speaker ?? null, account_email: row.user_id ? emails.get(row.user_id) ?? null : null })
    }
    cursor = page[page.length - 1]
  }
}

function csvCell(value: string | number | null | undefined) {
  let text = String(value ?? "")
  if (/^[\t\r\n]|^\s*[=+@-]/.test(text)) text = "'" + text
  return `"${text.replaceAll('"', '""')}"`
}

export function proposalsToCSV(proposals: readonly AdminProposal[], locale: Locale) {
  const zh = locale === "zh"
  const headers = zh
    ? ["投稿编号", "标题", "中文标题", "议题简介", "中文简介", "议题大纲", "投稿语言", "演讲类型", "时长（分钟）", "审核状态",
      "讲者姓名", "单位", "职位", "讲者简介", "讲者照片链接", "访客联系邮箱", "审核备注", "提交时间（ISO 8601）"]
    : ["Submission ID", "Title", "Chinese title", "Abstract", "Chinese abstract", "Outline", "Language", "Session type", "Minutes", "Review status",
      "Speaker name", "Organization", "Job title", "Speaker bio", "Speaker photo URL", "Guest contact email", "Review notes", "Submitted at (ISO 8601)"]
  for (let i = 1; i <= 2; i++) headers.push(...(zh ? [`共同讲者 ${i} 姓名`, `共同讲者 ${i} 邮箱`, `共同讲者 ${i} 单位`, `共同讲者 ${i} 简介`] : [`Co-speaker ${i} name`, `Co-speaker ${i} email`, `Co-speaker ${i} company`, `Co-speaker ${i} bio`]))
  headers.push(zh ? "平均评分（满分 5 分）" : "Average review score (out of 5)")
  const rows = proposals.map((proposal) => {
    const details = proposal.proposal_details
    const type = topicTypes.find(value => value === proposal.type)
    return [
      proposal.id, proposal.title, proposal.title_zh, proposal.abstract, proposal.abstract_zh, details?.outline,
      details?.language === "zh" ? "中文" : details?.language === "en" ? "English" : "",
      type ? topicLabels[type][zh ? 0 : 1] : proposal.type, proposal.duration, cfp[proposal.status]?.[locale] ?? proposal.status,
      details?.full_name || proposal.profiles?.full_name, details?.company || proposal.profiles?.company,
      details?.position, details?.bio, details?.photo_url, proposal.guest_email, proposal.admin_feedback, proposal.created_at,
      ...[0, 1].flatMap(index => { const speaker = proposal.co_speakers?.[index]; return [speaker?.name, speaker?.email, speaker?.company, speaker?.bio] }),
      proposal.evaluation_score?.average?.toFixed(1),
    ]
  })
  return "\uFEFF" + [headers, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n")
}
