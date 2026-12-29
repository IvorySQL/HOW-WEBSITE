import assert from "node:assert/strict"
import { test } from "node:test"
import { disableManagedAccount } from "../src/lib/admin/disable-account.ts"
import { beginAccountDisable } from "../src/lib/admin/accounts.ts"

const id = "11111111-1111-4111-8111-111111111111"
const input = { id, expectedRole: "user", reason: "  Suspicious registration  " }
const disabled = { id, disabledAt: "2026-12-29T21:00:00Z", authBanConfirmedAt: null, changed: true }
const confirmed = { ...disabled, authBanConfirmedAt: "2026-12-29T21:00:01Z", changed: false }

test("disable commits the database block before banning sign-in and acknowledges only a confirmed ban", async () => {
  const calls = []
  const db = { rpc: async (name, args) => { calls.push(name); assert.deepEqual(args, { p_account_id: id, p_expected_role: "user", p_reason: "Suspicious registration" }); return { data: disabled } } }
  const admin = {
    auth: { admin: { updateUserById: async (target, args) => { calls.push("ban"); assert.equal(target, id); assert.deepEqual(args, { ban_duration: "876000h" }); return { data: { user: { id } } } } } },
    rpc: async (name, args) => { calls.push(name); assert.deepEqual(args, { p_account_id: id }); return { data: confirmed } },
  }
  assert.deepEqual(await disableManagedAccount(db, admin, input), confirmed)
  assert.deepEqual(calls, ["disable_managed_account", "ban", "confirm_managed_account_disabled"])
})

test("invalid disable requests and database denials never call the Auth Admin API", async () => {
  const unexpected = () => assert.fail("Unexpected privileged request")
  for (const change of [{ id: "bad" }, { reason: " " }, { reason: "x".repeat(501) }, { expectedRole: "owner" }, { actorId: id }]) {
    await assert.rejects(disableManagedAccount({ rpc: unexpected }, {}, { ...input, ...change }), { code: "invalid" })
  }
  for (const [message, code] of [["ACCOUNT_FORBIDDEN", "forbidden"], ["ACCOUNT_SELF_DISABLE", "self_disable"], ["ACCOUNT_LAST_ADMIN", "last_admin"], ["ACCOUNT_ROLE_CONFLICT", "conflict"], ["ACCOUNT_NOT_FOUND", "not_found"]]) {
    await assert.rejects(disableManagedAccount({ rpc: async () => ({ error: { message } }) }, {}, input), { code })
  }
})

test("Auth failures leave the committed disable intact and surface a safe retry state", async () => {
  let blocks = 0
  const db = { rpc: async () => { blocks++; return { data: { ...disabled, changed: blocks === 1 } } } }
  for (const fail of [async () => ({ error: { message: "secret service key" } }), async () => { throw new Error("secret URL") }]) {
    const admin = { auth: { admin: { updateUserById: fail } }, rpc: () => assert.fail("Cannot confirm a failed ban") }
    await assert.rejects(disableManagedAccount(db, admin, input), error => error.code === "ban_pending" && !error.message.includes("secret"))
  }
  const admin = { auth: { admin: { updateUserById: async () => ({ data: { user: { id } } }) } }, rpc: async () => ({ data: confirmed }) }
  assert.deepEqual(await disableManagedAccount(db, admin, input), confirmed)
  assert.equal(blocks, 3)
})

test("lost acknowledgements, wrong targets and malformed responses never report a completed disable", async () => {
  for (const response of [{ error: { message: "failed" } }, { data: disabled }, { data: { ...confirmed, id: "22222222-2222-4222-8222-222222222222" } }, { data: null }]) {
    const db = { rpc: async () => ({ data: disabled }) }
    const admin = { auth: { admin: { updateUserById: async () => ({ data: { user: { id } } }) } }, rpc: async () => response }
    await assert.rejects(disableManagedAccount(db, admin, input), { code: "ban_pending" })
  }
  await assert.rejects(beginAccountDisable({ rpc: async () => ({ data: { ...disabled, id: "22222222-2222-4222-8222-222222222222" } }) }, input), { code: "failed" })
})

test("retry of a completed disable does not repeat the Auth mutation", async () => {
  assert.deepEqual(await disableManagedAccount({ rpc: async () => ({ data: confirmed }) }, {}, input), confirmed)
})
