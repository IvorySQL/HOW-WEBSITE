import assert from "node:assert/strict"
import { test } from "node:test"
import { createClient } from "@supabase/supabase-js"
import { confirmOwnSession } from "../src/lib/profile/data.ts"
import { mountAccountScreen, profile, text } from "./helpers/mount-account-screen.mjs"

function client(reply, owner = "owner") {
  const db = createClient("https://db.example.test", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: reply },
  })
  db.auth.getUser = async () => ({ data: { user: owner ? { id: owner } : null }, error: null })
  return db
}

test("confirmation updates only the owner's accepted session", async () => {
  const db = client((input, options) => {
    const params = new URL(input).searchParams
    assert.equal(options.method, "PATCH")
    assert.equal(params.get("user_id"), "eq.owner")
    assert.equal(params.get("id"), "eq.talk")
    assert.equal(params.get("status"), "eq.approved")
    assert.deepEqual(JSON.parse(options.body), { status: "confirmed" })
    return Response.json({ id: "talk", status: "confirmed" })
  })
  assert.equal((await confirmOwnSession(db, "owner", "talk")).status, "confirmed")
})

test("confirmation rejects account changes, missing rows and changed review decisions", async () => {
  for (const owner of [null, "other"]) {
    await assert.rejects(confirmOwnSession(client(() => { throw Error("Unexpected write") }, owner), "owner", "talk"), /account_changed/)
  }
  for (const status of [null, "pending", "waitlisted", "rejected"]) {
    const db = client((_url, options) => Response.json(options.method === "PATCH" ? null : status ? { id: "talk", status } : null))
    await assert.rejects(confirmOwnSession(db, "owner", "talk"), /confirmation_failed/)
  }
})

test("confirmation safely recovers an already confirmed row after a lost response", async () => {
  const db = client((_url, options) => {
    if (options.method === "PATCH") throw Error("response lost")
    return Response.json({ id: "talk", status: "confirmed" })
  })
  assert.equal((await confirmOwnSession(db, "owner", "talk")).status, "confirmed")
})

test("profile offers confirmation only for accepted proposals and updates the badge", async t => {
  const h = mountAccountScreen("profile", {
    loadProfile: async (_db, id) => ({ profile: profile(id), registrations: [], sessions: ["pending", "approved", "confirmed", "rejected", "waitlisted"].map(status => ({ id: status, title: status, status, duration: 30, type: "talk" })) }),
    confirmSession: async (_db, owner, id) => {
      assert.equal(owner, "A")
      assert.equal(id, "approved")
      return { id, status: "confirmed" }
    },
  })
  t.after(h.unmount)
  await h.flush()
  const commands = h.nodes().filter(node => node.type === "Button" && text(node).includes("Confirm attendance"))
  assert.equal(commands.length, 1)
  await commands[0].props.onClick()
  await h.flush()
  assert.equal(h.nodes().filter(node => node.type === "Button" && text(node).includes("Confirm attendance")).length, 0)
  assert.equal(h.nodes().filter(node => node.type === "Badge" && text(node) === "Confirmed").length, 2)
})

test("a delayed confirmation cannot update a different account's profile screen", async t => {
  let resolve
  const h = mountAccountScreen("profile", {
    loadProfile: async (_db, id) => ({ profile: profile(id), registrations: [], sessions: [{ id: `${id}-talk`, title: `${id}-talk`, status: "approved", duration: 30, type: "talk" }] }),
    confirmSession: () => new Promise(done => { resolve = done }),
  })
  t.after(h.unmount)
  await h.flush()
  const pending = h.nodes().find(node => node.type === "Button" && text(node).includes("Confirm attendance")).props.onClick()
  h.event("B")
  await h.flush()
  resolve({ id: "A-talk", status: "confirmed" })
  await pending
  await h.flush()
  assert.ok(!h.text().includes("A-talk"))
  assert.ok(h.text().includes("B-talk"))
  assert.equal(h.notifications.length, 0)
})
