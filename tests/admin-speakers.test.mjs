import assert from "node:assert/strict"
import { test } from "node:test"
import { createClient } from "@supabase/supabase-js"
import { loadAdminSpeakers } from "../src/lib/admin/speakers.ts"
function client(fetch) {
 return createClient("https://db.example.test", "test-key", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch } })
}
const speaker = { id: "a", name: "Speaker", source: "cfp", publication_status: "draft" }
const association = { speaker_id: "a", session_id: "session-a", position: 0, role: "primary", contact_email: "guest@example.test", session: { id: "session-a", title: "Title", status: "pending", user_id: null, withdrawn_at: null } }
test("directory loads primary/co-speaker roles and guest status across paginated associations", async () => {
 const db = client(input => {
  const url = new URL(input), q = url.searchParams
  if (url.pathname.endsWith("/speakers")) return Response.json(q.has("id") ? [] : [speaker])
  assert.equal(q.get("session.withdrawn_at"), "is.null")
  assert.equal(q.get("order"), "session_id.asc,position.asc")
  return Response.json(q.has("or") ? [] : [association, { ...association, role: "co", position: 1 }])
 })
 const [row] = await loadAdminSpeakers(db)
 assert.deepEqual(row.sessions.map(link => link.role), ["primary", "co"])
 assert.equal(row.sessions[0].email, "guest@example.test")
 assert.equal(row.sessions[0].guest, true)
})
test("manual speakers and published profiles remain without sessions, auto-created orphans are hidden", async () => {
 const db = client(input => {
  const url = new URL(input)
  return Response.json(url.pathname.endsWith("/speakers") && !url.searchParams.has("id") ? [speaker, { ...speaker, id: "b", source: "manual" }, { ...speaker, id: "c", publication_status: "published" }] : [])
 })
 assert.deepEqual((await loadAdminSpeakers(db)).map(row => row.id), ["b", "c"])
})
test("withdrawn associations are never displayed, and registered submissions lose the guest label", async () => {
 const db = client(input => {
  const url = new URL(input), q = url.searchParams
  if (url.pathname.endsWith("/speakers")) return Response.json(q.has("id") ? [] : [speaker])
  return Response.json(q.has("or") ? [] : [{ ...association, session: { ...association.session, user_id: "owner" } }, { ...association, position: 1, session: { ...association.session, withdrawn_at: "now" } }])
 })
 const [row] = await loadAdminSpeakers(db)
 assert.equal(row.sessions.length, 1)
 assert.equal(row.sessions[0].guest, false)
})
test("failed association reads fail the whole directory rather than hiding sessions", async () => {
 const db = client(input => new URL(input).pathname.endsWith("/speakers") ? Response.json([]) : Response.json({ message: "association unavailable" }, { status: 403 }))
 await assert.rejects(loadAdminSpeakers(db), { message: "association unavailable" })
})
