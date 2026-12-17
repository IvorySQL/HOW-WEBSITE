import assert from "node:assert/strict"
import { test } from "node:test"
import { createClient } from "@supabase/supabase-js"
import { managePendingProposal } from "../src/lib/cfp/service.ts"
const owner = "ac98746e-6119-4a8c-8c59-b1827ce26301"
const id = "ac98746e-6119-4a8c-8c59-b1827ce26311"
const row = { id, user_id: owner, title: "Old", abstract: "Abstract", type: "talk", duration: 30, status: "pending", withdrawn_at: null, updated_at: "2026-12-17T12:00:00.123456Z", proposal_details: { full_name: "Speaker", outline: "Old outline", has_guest_photo: true } }
const base = { id, expectedUserId: owner, expectedUpdatedAt: row.updated_at }
const edit = { ...base, title: "Updated", abstract: "New abstract", titleZh: "", abstractZh: "", type: "talk", duration: 45, outline: "New outline" }
function client(fetch, user = owner) {
  const db = createClient("https://db.example.test", "test-key", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch } })
  db.auth.getUser = async () => ({ data: { user: user ? { id: user } : null }, error: null })
  return db
}
test("pending edits are conditional on owner, review status, withdrawal and exact timestamp; speaker snapshot is preserved", async () => {
  const db = client((url, options) => {
    const query = new URL(url).searchParams
    assert.equal(query.get("id"), `eq.${id}`)
    assert.equal(query.get("user_id"), `eq.${owner}`)
    if (options.method !== "PATCH") return Response.json(row)
    assert.equal(query.get("status"), "eq.pending")
    assert.equal(query.get("withdrawn_at"), "is.null")
    assert.equal(query.get("updated_at"), `eq.${row.updated_at}`)
    const patch = JSON.parse(options.body)
    assert.deepEqual(patch.proposal_details, { ...row.proposal_details, outline: "New outline" })
    assert.equal(patch.title, "Updated")
    return Response.json({ ...row, ...patch })
  })
  assert.equal((await managePendingProposal(db, edit)).title, "Updated")
})
test("withdrawal writes only the withdrawal marker and retry is idempotent", async () => {
  let saved = row
  let writes = 0
  const db = client((_url, options) => {
    if (options.method === "PATCH") {
      writes++
      const patch = JSON.parse(options.body)
      assert.deepEqual(Object.keys(patch), ["withdrawn_at"])
      saved = { ...row, ...patch }
    }
    return Response.json(saved)
  })
  assert.ok((await managePendingProposal(db, base, true)).withdrawn_at)
  assert.ok((await managePendingProposal(db, base, true)).withdrawn_at)
  assert.equal(writes, 1)
})
test("reviewed, withdrawn, stale and missing proposals cannot be edited or withdrawn", async () => {
  for (const current of [null, ...["approved", "confirmed", "waitlisted", "rejected"].map(status => ({ ...row, status })), { ...row, updated_at: "changed" }]) {
    for (const withdraw of [false, true]) {
      const db = client((_url, options) => { assert.notEqual(options.method, "PATCH"); return Response.json(current) })
      await assert.rejects(managePendingProposal(db, withdraw ? base : edit, withdraw), /proposal_changed/)
    }
  }
  await assert.rejects(managePendingProposal(client(() => Response.json({ ...row, withdrawn_at: "now" })), edit), /proposal_changed/)
})
test("authentication mismatch and unsupported duration fail without writing", async () => {
  for (const user of [null, "another-account"]) {
    await assert.rejects(managePendingProposal(client(() => { throw Error("unexpected query") }, user), edit), /login_required|account_changed/)
  }
  const db = client((_url, options) => { assert.notEqual(options.method, "PATCH"); return Response.json(row) })
  await assert.rejects(managePendingProposal(db, { ...edit, duration: 60 }), /invalid_input/)
})
test("admin review or competing edit between read and write reports conflict", async () => {
  const db = client((_url, options) => Response.json(options.method === "PATCH" ? null : row))
  await assert.rejects(managePendingProposal(db, edit), /proposal_changed/)
  await assert.rejects(managePendingProposal(db, base, true), /proposal_changed/)
})
