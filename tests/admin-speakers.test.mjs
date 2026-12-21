import assert from "node:assert/strict"
import { test } from "node:test"
import { createClient } from "@supabase/supabase-js"
import { loadAdminSpeakers } from "../src/lib/admin/speakers.ts"
function client(fetch, accounts = [], scores = () => Response.json([])) {
 return createClient("https://db.example.test", "test-key", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (input, init) => new URL(input).pathname.endsWith("/rpc/admin_speaker_accounts") ? Response.json(accounts) : new URL(input).pathname.endsWith("/rpc/proposal_evaluation_scores") ? scores(input, init) : fetch(input, init) } })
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

test("verified accounts group guest and registered proposals under the account profile", async () => {
 const db = client(input => {
  const url = new URL(input), q = url.searchParams
  if (url.pathname.endsWith("/speakers")) return Response.json(q.has("id") ? [] : [speaker, { ...speaker, id: "b", name: "Account name", profile_id: "owner" }])
  return Response.json(q.has("or") ? [] : [association, { ...association, speaker_id: "b", session_id: "session-b", session: { ...association.session, id: "session-b", user_id: "owner" } }])
 }, [{ speaker_id: "a", registered_profile_id: "owner" }, { speaker_id: "b", registered_profile_id: "owner" }])
 const rows = await loadAdminSpeakers(db)
 assert.equal(rows.length, 1)
 assert.equal(rows[0].id, "b")
 assert.equal(rows[0].name, "Account name")
 assert.equal(rows[0].registered, true)
 assert.equal(rows[0].sessions.length, 2)
 assert.equal(rows[0].sessions[1].guest, true)
 assert.equal(rows[0].otherRecords[0].id, "a")
})
test("matching names and contact emails alone do not group unverified accounts", async () => {
 const db = client(input => {
  const url = new URL(input), q = url.searchParams
  if (url.pathname.endsWith("/speakers")) return Response.json(q.has("id") ? [] : [speaker, { ...speaker, id: "b", profile_id: "owner" }])
  return Response.json(q.has("or") ? [] : [association, { ...association, speaker_id: "b", session_id: "session-b", session: { ...association.session, id: "session-b", user_id: "owner" } }])
 })
 assert.equal((await loadAdminSpeakers(db)).length, 2)
})
test("published duplicate records remain manageable within a single registered speaker", async () => {
 const db = client(input => {
  const url = new URL(input)
  return Response.json(url.pathname.endsWith("/speakers") && !url.searchParams.has("id") ? [
   { ...speaker, publication_status: "published" }, { ...speaker, id: "b", profile_id: "owner" }
  ] : [])
 }, [{ speaker_id: "a", registered_profile_id: "owner" }, { speaker_id: "b", registered_profile_id: "owner" }])
 const [row] = await loadAdminSpeakers(db)
 assert.equal(row.id, "b")
 assert.equal(row.otherRecords[0].publication_status, "published")
})
test("identity lookup errors fail visibly instead of silently showing duplicate guest cards", async () => {
 const db = createClient("https://db.example.test", "test-key", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: input => {
  const url = new URL(input)
  if (url.pathname.endsWith("/rpc/admin_speaker_accounts")) return Response.json({ message: "identity unavailable" }, { status: 403 })
  return Response.json(url.pathname.endsWith("/speakers") && !url.searchParams.has("id") ? [speaker] : [])
 } } })
 await assert.rejects(loadAdminSpeakers(db), { message: "identity unavailable" })
})
test("small directories load scores in one additional batch, without empty pagination probes", async () => {
 const requests = []
 const db = createClient("https://db.example.test", "test-key", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (input, init) => {
  const url = new URL(input)
  requests.push(url.pathname)
  if (url.pathname.includes("/rpc/")) return Response.json([])
  assert.match(new Headers(init.headers).get("prefer"), /count=exact/)
  return Response.json(url.pathname.endsWith("/speakers") ? [speaker] : [association], { headers: { "content-range": "0-0/1" } })
 } } })
 assert.equal((await loadAdminSpeakers(db)).length, 1)
 assert.equal(requests.length, 4)
})
test("a server row cap below the requested limit does not truncate the directory", async () => {
 let speakerReads = 0
 const db = client(input => {
  const url = new URL(input)
  if (!url.pathname.endsWith("/speakers")) return Response.json([], { headers: { "content-range": "*/0" } })
  speakerReads++
  const afterFirst = url.searchParams.has("id")
  return Response.json([{ ...speaker, id: afterFirst ? "b" : "a", source: "manual" }], { headers: { "content-range": afterFirst ? "0-0/1" : "0-0/2" } })
 })
 assert.deepEqual((await loadAdminSpeakers(db)).map(row => row.id), ["a", "b"])
 assert.equal(speakerReads, 2)
})

test("primary and co-speakers share proposal scores, with unrated proposals kept distinct", async () => {
 const rated = "11111111-1111-4111-8111-111111111111", unrated = "22222222-2222-4222-8222-222222222222"
 const score = { session_id: rated, average: 4.5, ratings: 2, evaluations: 3 }
 const empty = { session_id: unrated, average: null, ratings: 0, evaluations: 1 }
 const links = [
  { ...association, session_id: rated, session: { ...association.session, id: rated } },
  { ...association, speaker_id: "b", role: "co", position: 1, session_id: rated, session: { ...association.session, id: rated } },
  { ...association, session_id: unrated, session: { ...association.session, id: unrated } },
 ]
 const db = client(input => {
  const url = new URL(input)
  const rows = url.pathname.endsWith("/speakers") ? [speaker, { ...speaker, id: "b" }] : links
  return Response.json(rows, { headers: { "content-range": `0-${rows.length-1}/${rows.length}` } })
 }, [], (_input, init) => {
  assert.deepEqual(JSON.parse(init.body), { p_session_ids: [rated, unrated] }, "Shared proposals should only be fetched once")
  return Response.json([score, empty])
 })
 const [primary, co] = await loadAdminSpeakers(db)
 assert.deepEqual(primary.sessions[0].evaluation_score, score)
 assert.deepEqual(co.sessions[0].evaluation_score, score)
 assert.deepEqual(primary.sessions[1].evaluation_score, empty)
})

test("score lookups respect the RPC batch limit for large speaker directories", async () => {
 const links = Array.from({ length: 1001 }, (_, i) => {
  const id = `11111111-1111-4111-8111-${String(i).padStart(12, "0")}`
  return { ...association, session_id: id, session: { ...association.session, id } }
 })
 const batches = []
 const db = client(input => {
  const url = new URL(input)
  const rows = url.pathname.endsWith("/speakers") ? [speaker] : url.searchParams.has("or") ? links.slice(1000) : links.slice(0, 1000)
  const remaining = url.pathname.endsWith("/speakers") ? 1 : url.searchParams.has("or") ? 1 : 1001
  return Response.json(rows, { headers: { "content-range": `0-${rows.length-1}/${remaining}` } })
 }, [], (_input, init) => {
  const ids = JSON.parse(init.body).p_session_ids
  batches.push(ids.length)
  return Response.json(ids.map(session_id => ({ session_id, average: 3, ratings: 1, evaluations: 1 })))
 })
 const [row] = await loadAdminSpeakers(db)
 assert.deepEqual(batches, [1000, 1])
 assert.equal(row.sessions.length, 1001)
 assert.equal(row.sessions.at(-1).evaluation_score.average, 3)
})

test("failed score lookups report an error instead of displaying proposals as unrated", async () => {
 const db = client(input => {
  const rows = new URL(input).pathname.endsWith("/speakers") ? [speaker] : [association]
  return Response.json(rows, { headers: { "content-range": "0-0/1" } })
 }, [], () => Response.json({ message: "score lookup failed" }, { status: 500 }))
 await assert.rejects(loadAdminSpeakers(db), { code: "failed" })
})
