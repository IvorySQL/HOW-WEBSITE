import assert from "node:assert/strict"
import { test } from "node:test"
import { matchesProposal, matchesSpeaker } from "../src/lib/admin/directory-filters.ts"

const proposalFilters = { search: "", status: "all", type: "all", language: "all", publication: "all", account: "all" }
const speakerFilters = { search: "", role: "all", publication: "all", account: "all" }
const proposal = { id: "proposal-1", title: "Postgres performance", user_id: "owner", status: "approved", type: "workshop", publication_status: "draft", proposal_details: { language: "zh", full_name: "Speaker" }, account_email: "speaker@example.test" }

test("proposal filters combine review, type, language, publication, account and search", () => {
 const filters = { search: " SPEAKER@EXAMPLE.TEST ", status: "approved", type: "workshop", language: "zh", publication: "draft", account: "registered" }
 assert.equal(matchesProposal(proposal, filters), true)
 for (const [key, value] of Object.entries({ status: "pending", type: "talk", language: "en", publication: "published", account: "guest", search: "missing" })) {
  assert.equal(matchesProposal(proposal, { ...filters, [key]: value }), false, key)
 }
 assert.equal(matchesProposal(proposal, proposalFilters), true)
})
test("legacy proposals with no language are not assumed to be English", () => {
 const legacy = { ...proposal, proposal_details: null }
 assert.equal(matchesProposal(legacy, { ...proposalFilters, language: "unknown" }), true)
 assert.equal(matchesProposal(legacy, { ...proposalFilters, language: "en" }), false)
})
const speaker = { name: "Account name", name_zh: "讲者", company: "Acme", registered: true, publication_status: "draft",
 sessions: [{ id: "s1", role: "primary", guest: false, email: "speaker@example.test" }, { id: "s2", role: "co", guest: true, email: "previous@example.test" }],
 otherRecords: [{ name: "Previous name", publication_status: "published" }] }
test("registered speakers with guest history match both roles but not the guest filter", () => {
 for (const role of ["primary", "co"]) assert.equal(matchesSpeaker(speaker, { ...speakerFilters, account: "registered", role }), true)
 assert.equal(matchesSpeaker(speaker, { ...speakerFilters, account: "guest" }), false)
 assert.equal(matchesSpeaker({ ...speaker, registered: false }, { ...speakerFilters, account: "guest" }), true)
})
test("speaker search includes bilingual names, companies, emails and grouped records", () => {
 for (const search of ["讲者", " ACME ", "PREVIOUS@EXAMPLE.TEST", "previous name"]) {
  assert.equal(matchesSpeaker(speaker, { ...speakerFilters, search }), true, search)
 }
 assert.equal(matchesSpeaker(speaker, { ...speakerFilters, search: "missing" }), false)
})
test("publication considers every grouped speaker record and combines with other filters", () => {
 assert.equal(matchesSpeaker(speaker, { ...speakerFilters, publication: "published", role: "co", search: "acme" }), true)
 assert.equal(matchesSpeaker(speaker, { ...speakerFilters, publication: "draft" }), false)
 assert.equal(matchesSpeaker({ ...speaker, otherRecords: [] }, { ...speakerFilters, publication: "draft" }), true)
 assert.equal(matchesSpeaker({ name: "Manual", publication_status: "draft" }, speakerFilters), true)
 assert.equal(matchesSpeaker({ name: "Manual", publication_status: "draft" }, { ...speakerFilters, account: "guest" }), false)
})
