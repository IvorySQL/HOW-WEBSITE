import assert from "node:assert/strict"
import { test } from "node:test"
import { existsSync } from "node:fs"
import { createClient } from "@supabase/supabase-js"

async function moduleAt(path) {
  const url = new URL(path, import.meta.url)
  assert.ok(existsSync(url), `Missing reliability boundary: ${path}`)
  return import(url.href)
}
const cfp = () => moduleAt("../src/lib/cfp/service.ts")
const auth = () => moduleAt("../src/lib/auth/login.ts")
const redirects = () => moduleAt("../src/lib/auth/redirect.ts")
const user = { id: "11111111-1111-4111-8111-111111111111", email: "speaker@example.test", email_confirmed_at: "2026-01-01" }
const input = { requestId: "22222222-2222-4222-8222-222222222222", expectedUserId: user.id, title: "  PostgreSQL  ", titleZh: "", abstract: "  Abstract  ", abstractZh: "", duration: 30, type: "talk" }
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } })
function client(fetch, currentUser = user, error = null) {
  const db = createClient("https://isolated.example.test", "test-key", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (url, options) => new URL(url).pathname.endsWith("site_settings_releases") ? json({ payload: {} }) : fetch(url, options) } })
  db.auth.getUser = async () => ({ data: { user: currentUser }, error })
  return db
}
const row = { id: input.requestId, user_id: user.id, title: "PostgreSQL", title_zh: null, abstract: "Abstract", abstract_zh: null, duration: 30, type: "talk", status: "pending", admin_feedback: null, created_at: "2026-10-10" }

test("CFP reads distinguish signed-out, empty, Auth failure and proposal query failure", async () => {
  const { loadCFPData } = await cfp()
  const guest = await loadCFPData(client(() => { throw Error("should not read private proposal data") }, null, { name: "AuthSessionMissingError" }))
  assert.equal(guest.user, null)
  assert.deepEqual(guest.sessions, [])
  assert.ok(guest.policy?.sessionTypes.includes("talk"))
  assert.equal((await loadCFPData(client(() => json([])))).sessions.length, 0)
  await assert.rejects(loadCFPData(client(() => json([]), null, { name: "AuthRetryableFetchError" })), e => e.code === "load_failed")
  await assert.rejects(loadCFPData(client(() => json({ message: "private query failure" }, 503))), e => e.code === "load_failed")
})

test("CFP validates blank Unicode text, length, duration and untrusted ownership fields", async () => {
  const { parseProposalInput } = await cfp()
  assert.equal(parseProposalInput(input).title, "PostgreSQL")
  assert.equal(parseProposalInput(input).abstract, "Abstract")
  for (const changed of [{ title: "\u3000\t\u00a0" }, { abstract: "\n\ufeff " }, { title: "a".repeat(201) }, { abstract: "a".repeat(10001) }, { duration: -1 }, { duration: 31 }, { type: "other" }, { requestId: "bad" }, { userId: user.id }, { status: "approved" }]) {
    assert.throws(() => parseProposalInput({ ...input, ...changed }), e => e.code === "invalid_input")
  }
})

test("CFP refuses to initialize editable profile details when the profile cannot be loaded", async () => {
  const { loadCFPData } = await cfp()
  for (const response of [json(null), json({ message: "unavailable" }, 503)]) {
    await assert.rejects(loadCFPData(client(url => new URL(url).pathname.endsWith("profiles") ? response : json([]))), e => e.code === "load_failed")
  }
})

test("CFP derives confirmed owner from Auth and requires the inserted row", async () => {
  const { submitProposal } = await cfp()
  let writes = 0
  const db = client((url, options) => {
    if (options.method === "POST") {
      writes++
      const saved = JSON.parse(options.body)
      assert.equal(saved.user_id, user.id)
      assert.equal(saved.title, "PostgreSQL")
      assert.equal(saved.status, "pending")
      assert.equal(saved.publication_status, "draft")
      return json(row)
    }
    return json(null)
  })
  assert.equal((await submitProposal(db, input)).id, input.requestId)
  assert.equal(writes, 1)
  await assert.rejects(submitProposal(client(() => json(null), null), input), e => e.code === "login_required")
  await assert.rejects(submitProposal(client(() => json(null), { ...user, email_confirmed_at: null }), input), e => e.code === "email_not_verified")
  await assert.rejects(submitProposal(client(() => json(null)), input), e => e.code === "operation_failed")
})

test("same CFP request retries recover one proposal but changed content or another owner cannot", async () => {
  const { submitProposal } = await cfp()
  const db = client(() => json(row))
  assert.equal((await submitProposal(db, input)).id, row.id)
  await assert.rejects(submitProposal(db, { ...input, title: "Changed" }), e => e.code === "request_conflict")
  await assert.rejects(submitProposal(client(() => json({ ...row, user_id: "other" })), input), e => e.code === "request_conflict")
})

test("one authenticated owner can create multiple CFP proposals with independent request IDs", async () => {
  const { submitProposal } = await cfp()
  const saved = new Map()
  const db = client((url, options) => {
    if (options.method === "POST") {
      const values = JSON.parse(options.body)
      const proposal = { ...row, ...values }
      saved.set(values.id, proposal)
      return json(proposal)
    }
    const id = new URL(url).searchParams.get("id")?.replace(/^eq\./, "")
    return json(saved.get(id) ?? null)
  })
  const second = { ...input, requestId: "33333333-3333-4333-8333-333333333333", title: "Second session" }
  assert.equal((await submitProposal(db, input)).id, input.requestId)
  assert.equal((await submitProposal(db, second)).id, second.requestId)
  assert.equal((await submitProposal(db, second)).id, second.requestId)
  assert.equal(saved.size, 2)
  assert.ok([...saved.values()].every(proposal => proposal.user_id === user.id))
})

test("concurrent duplicate CFP insert re-reads the matching row after unique violation", async () => {
  const { submitProposal } = await cfp()
  let reads = 0
  const db = client((url, options) => options.method === "POST" ? json({ code: "23505", message: "private" }, 409) : json(++reads === 1 ? null : row))
  assert.equal((await submitProposal(db, input)).id, row.id)
  assert.equal(reads, 2)
  await assert.rejects(submitProposal(client((url, options) => options.method === "POST" ? json({ message: "private" }, 403) : json(null)), input), e => e.code === "operation_failed" && !e.message.includes("private"))
})

test("CFP recovers a committed insert whose HTTP response was lost without resubmitting", async () => {
  const { submitProposal } = await cfp()
  let saved = false
  let writes = 0
  const db = client((url, options) => {
    if (options.method === "POST") { saved = true; writes++; throw Error("response lost") }
    return json(saved ? row : null)
  })
  assert.equal((await submitProposal(db, input)).id, row.id)
  assert.equal((await submitProposal(db, input)).id, row.id)
  assert.equal(writes, 1)
})

test("Auth redirects preserve internal targets and reject schemes, hosts, control characters and loops", async () => {
  const { safeAuthRedirect } = await redirects()
  assert.equal(safeAuthRedirect("/cfp?tab=submissions#mine"), "/cfp?tab=submissions#mine")
  assert.equal(safeAuthRedirect("/cfp?query=hello%20world"), "/cfp?query=hello%20world")
  assert.equal(safeAuthRedirect("/x/..//evil.example/path"), "/")
  for (const path of [null, "", "https://evil.example", "javascript:alert(1)", "//evil.example", "/\\evil.example", "/%2f%2fevil.example", "/%5cevil.example", "/\nevil", "/auth/login", "/auth/callback?next=/cfp", "/auth/signout", "/x/../auth/login", "/%61uth/login", "/%zz"]) assert.equal(safeAuthRedirect(path), "/", String(path))
})

test("CFP refuses a draft from the previously signed-in account before reading or writing", async () => {
  const { submitProposal } = await cfp()
  let requests = 0
  await assert.rejects(submitProposal(client(() => { requests++; return json(null) }, { ...user, id: "33333333-3333-4333-8333-333333333333" }), input), e => e.code === "account_changed")
  assert.equal(requests, 0)
})

test("Auth error codes are mapped without backend message leakage", async () => {
  const { authErrorCode } = await auth()
  assert.equal(authErrorCode({ code: "invalid_credentials" }), "invalid_credentials")
  assert.equal(authErrorCode({ code: "email_not_confirmed" }), "email_not_confirmed")
  assert.equal(authErrorCode({ code: "email_exists" }), "email_exists")
  assert.equal(authErrorCode({ code: "user_already_exists" }), "email_exists")
  assert.equal(authErrorCode({ status: 429 }), "rate_limited")
  assert.equal(authErrorCode({ message: "private internal detail" }), "operation_failed")
})

test("magic-link login normalizes email, enables signup, and handles errors without requiring a session", async () => {
  const { signInAccount } = await auth()
  const db = client(() => json(null))
  const callback = "https://conference.example/auth/callback?next=%2Fcfp"
  db.auth.signInWithOtp = async ({ email, options }) => {
    assert.equal(email, "speaker@example.test")
    assert.equal(options.emailRedirectTo, callback)
    assert.equal(options.shouldCreateUser, true)
    assert.equal(options.data.privacyAccepted, true)
    return { data: { user: null, session: null }, error: null }
  }
  await signInAccount(db, { email: " speaker@example.test ", privacyAccepted: true }, callback)
  for (const input of [{ email: "bad", privacyAccepted: true }, { email: user.email }, { email: user.email, privacyAccepted: true, password: "old-password" }]) {
    await assert.rejects(signInAccount(db, input, callback), e => e.code === "invalid_input")
  }
  db.auth.signInWithOtp = async () => ({ data: { user: null, session: null }, error: { status: 429 } })
  await assert.rejects(signInAccount(db, { email: user.email, privacyAccepted: true }, callback), e => e.code === "rate_limited")
  db.auth.signInWithOtp = async () => { throw Error("private network failure") }
  await assert.rejects(signInAccount(db, { email: user.email, privacyAccepted: true }, callback), e => e.code === "operation_failed")
})
