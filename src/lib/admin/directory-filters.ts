import type { AdminProposal } from "./proposals.ts"
import type { AdminSpeaker } from "./speakers.ts"

export type ProposalFilters = { search: string; status: string; type: string; language: string; publication: string; account: string }
export type SpeakerFilters = { search: string; role: string; account: string; publication: string }

function matchesSearch(values: (string | null | undefined)[], search: string) {
  const query = search.trim().toLocaleLowerCase()
  return !query || values.some(value => value?.toLocaleLowerCase().includes(query))
}
function matchesPublication(published: boolean, filter: string) {
  return filter === "all" || published === (filter === "published")
}
export function matchesProposal(proposal: AdminProposal, filters: ProposalFilters) {
  return (filters.status === "all" || proposal.status === filters.status)
    && (filters.type === "all" || proposal.type === filters.type)
    && (filters.language === "all" || (proposal.proposal_details?.language ?? "unknown") === filters.language)
    && matchesPublication(proposal.publication_status === "published", filters.publication)
    && (filters.account === "all" || (filters.account === "guest" ? !proposal.user_id : !!proposal.user_id))
    && matchesSearch([proposal.title, proposal.title_zh, proposal.proposal_details?.full_name, proposal.profiles?.full_name,
      proposal.guest_email, proposal.account_email, proposal.id], filters.search)
}
export function matchesSpeaker(speaker: AdminSpeaker, filters: SpeakerFilters) {
  const records = [speaker, ...(speaker.otherRecords ?? [])]
  const sessions = speaker.sessions ?? []
  const guest = !speaker.registered && sessions.some(session => session.guest)
  return (filters.role === "all" || sessions.some(session => session.role === filters.role))
    && (filters.account === "all" || (filters.account === "guest" ? guest : !!speaker.registered))
    && matchesPublication(records.some(record => record.publication_status === "published"), filters.publication)
    && matchesSearch([...records.flatMap(record => [record.name, record.name_zh, record.company, record.company_zh, record.title, record.title_zh]),
      ...sessions.map(session => session.email)], filters.search)
}
