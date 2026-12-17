import assert from "node:assert/strict"
import { test } from "node:test"
import { createClient } from "@supabase/supabase-js"
import { coSpeakersSchema } from "../src/lib/cfp/co-speakers.ts"
import { parseGuestProposalInput, parseProposalInput, submitProposal, managePendingProposal } from "../src/lib/cfp/service.ts"
import { proposalsToCSV } from "../src/lib/admin/proposals.ts"
import { parse } from "csv-parse/sync"
const photo = Buffer.from([255,216,255,1,2,255,217]).toString("base64")
const speaker = { name: "Co Speaker", email: " Co@Example.Test ", company: "Company", bio: "Bio", photo }
const owner = "11111111-1111-4111-8111-111111111111"
const input = { requestId: "22222222-2222-4222-8222-222222222222", expectedUserId: owner, title: "Talk", abstract: "Abstract", duration: 30, type: "talk", coSpeakers: [speaker], proposalDetails: { language: "en", full_name: "Primary", company: "Company", position: "Engineer", bio: "Bio", photo_url: null, outline: "" } }
const normalized = { ...speaker, email: "co@example.test" }
function db(fetch) {
 const client = createClient("https://db.example.test", "test-key", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch } })
 client.auth.getUser = async () => ({ data: { user: { id: owner, email_confirmed_at: "2026-01-01" } }, error: null })
 return client
}
test("guest and account submissions accept zero to two co-speakers and normalize email", () => {
 const guest = { ...input }; delete guest.expectedUserId
 for (const coSpeakers of [[], [speaker], [speaker, { ...speaker, photo: null }]]) {
  assert.equal(parseProposalInput({ ...input, coSpeakers }).coSpeakers.length, coSpeakers.length)
  assert.equal(parseGuestProposalInput({ ...guest, email: "guest@example.test", privacyAccepted: true, coSpeakers }).coSpeakers.length, coSpeakers.length)
 }
 assert.equal(parseProposalInput(input).coSpeakers[0].email, normalized.email)
 assert.deepEqual(parseProposalInput({ ...input, coSpeakers: undefined }).coSpeakers, [])
})
test("co-speaker validation rejects excess entries, missing fields, invalid emails, arbitrary URLs and oversized photos", () => {
 assert.equal(coSpeakersSchema.safeParse([speaker, speaker, speaker]).success, false)
 for (const patch of [{ name: " " }, { email: "invalid" }, { company: "" }, { bio: "" }, { bio: "x".repeat(4001) }, { photo: "https://tracker.test/photo" }, { photo: "/9j/" + "A".repeat(174764) }, { role: "admin" }]) {
  assert.equal(coSpeakersSchema.safeParse([{ ...speaker, ...patch }]).success, false)
 }
})
test("account submission recovery includes all co-speaker details and ignores JSON key order", async () => {
 const row = { id: input.requestId, user_id: owner, title: input.title, title_zh: null, abstract: input.abstract, abstract_zh: null, duration: 30, type: "talk", proposal_details: input.proposalDetails,
  co_speakers: [{ photo, bio: "Bio", company: "Company", email: normalized.email, name: "Co Speaker" }] }
 const client = db(() => Response.json(row))
 assert.equal((await submitProposal(client, input)).id, input.requestId)
 await assert.rejects(submitProposal(client, { ...input, coSpeakers: [{ ...speaker, bio: "Changed" }] }), /request_conflict/)
})
test("pending edits persist added co-speakers and allow removing all of them", async () => {
 const row = { id: input.requestId, user_id: owner, status: "pending", updated_at: "version", withdrawn_at: null, proposal_details: input.proposalDetails, co_speakers: [normalized] }
 for (const coSpeakers of [[speaker], []]) {
  const client = db((_url, options) => {
   if (options.method !== "PATCH") return Response.json(row)
   const patch = JSON.parse(options.body)
   assert.deepEqual(patch.co_speakers, coSpeakers.length ? [normalized] : [])
   return Response.json({ ...row, ...patch })
  })
  await managePendingProposal(client, { id: input.requestId, expectedUserId: owner, expectedUpdatedAt: "version", title: "Talk", titleZh: "", abstract: "Abstract", abstractZh: "", outline: "", duration: 30, type: "talk", coSpeakers })
 }
})
test("admin CSV includes co-speaker contact and bio without embedding image data", () => {
 const csv = proposalsToCSV([{ id: input.requestId, title: "Talk", status: "pending", co_speakers: [normalized] }], "en")
 const [row] = parse(csv, { columns: true, bom: true })
 assert.equal(row["Co-speaker 1 email"], normalized.email)
 assert.equal(row["Co-speaker 1 bio"], "Bio")
 assert.equal(row["Co-speaker 2 name"], "")
 assert.ok(!csv.includes(photo))
})
