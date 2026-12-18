import assert from "node:assert/strict"
import { test } from "node:test"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import ts from "typescript"
import { guestReceiptMessage, sendGuestReceipt, GuestReceiptEmailError } from "../src/lib/cfp/receipt-email.ts"
import { CFPError, parseGuestProposalInput } from "../src/lib/cfp/service.ts"

const id = "22222222-2222-4222-8222-222222222222"
const values = parseGuestProposalInput({ requestId: id, email: " Guest@Example.Test ", privacyAccepted: true, title: "PostgreSQL {email}", abstract: "Abstract", duration: 30, type: "talk", proposalDetails: { full_name: "Guest Speaker", company: "Company", position: "Engineer", bio: "Bio", language: "en", photo_url: null } })
const receipt = { id, email: values.email, name: values.proposalDetails.full_name, title: values.title }
const config = { apiKey: "test-secret", from: "HOW <hello@example.test>" }
const db = { rpc: async (name, args) => { assert.equal(name, "read_guest_cfp_receipt"); assert.deepEqual(args.p_proposal, values); return { data: receipt, error: null } } }
const pause = async () => {}

test("guest receipt uses the requested text and fixed production profile URL", () => {
 assert.equal(guestReceiptMessage(receipt).text, `Hi Guest Speaker,

We have received your session, “PostgreSQL {email}”, and it is pending review. We will notify you when a decision is available.

To view or edit your session, please sign in to your profile: https://ivorysql.io/profile
with guest@example.test.

Thank you for the submission!

The HOW 2027 team.`)
})
test("only the saved guest contact receives the receipt, with a stable proposal key", async () => {
 const requests = []
 const fetcher = async (url, options) => { requests.push(options); assert.equal(url, "https://api.resend.com/emails"); return Response.json({ id: "resend-id" }) }
 assert.equal(await sendGuestReceipt(db, values, config, fetcher), "sent")
 assert.equal(await sendGuestReceipt(db, values, config, fetcher), "sent")
 assert.equal(requests[0].headers["Idempotency-Key"], `how-cfp-receipt/${id}`)
 assert.equal(requests[0].headers.Authorization, "Bearer test-secret")
 assert.equal(requests[0].body, requests[1].body)
 assert.equal(requests[0].headers["Idempotency-Key"], requests[1].headers["Idempotency-Key"])
 assert.deepEqual(JSON.parse(requests[0].body).to, ["guest@example.test"])
})
test("timeouts and temporary provider errors retry the same payload/key", async () => {
 const requests = []
 const result = await sendGuestReceipt(db, values, config, async (_url, options) => {
  requests.push(options)
  if (requests.length === 1) throw new Error("timeout after accepting email")
  if (requests.length === 2) return Response.json({}, { status: 429 })
  return Response.json({ id: "resend-id" })
 }, pause)
 assert.equal(result, "sent")
 assert.equal(requests.length, 3)
 assert.equal(new Set(requests.map(r => r.body)).size, 1)
 assert.equal(new Set(requests.map(r => r.headers["Idempotency-Key"])).size, 1)
})
test("no email is sent for old, reviewed, missing, conflicting or unconfigured receipts", async () => {
 const never = () => { throw new Error("must not send") }
 assert.equal(await sendGuestReceipt({ rpc: async () => ({ data: null, error: null }) }, values, config, never), "skipped")
 await assert.rejects(sendGuestReceipt({ rpc: async () => ({ data: null, error: { message: "conflict" } }) }, values, config, never), /receipt_lookup_failed/)
 await assert.rejects(sendGuestReceipt({ rpc: async () => ({ data: { ...receipt, id: "33333333-3333-4333-8333-333333333333" }, error: null }) }, values, config, never), /receipt_lookup_failed/)
 await assert.rejects(sendGuestReceipt(db, values, {}, never), /not_configured/)
})
test("permanent failures stop immediately, ambiguous results have bounded retries", async () => {
 let calls = 0
 await assert.rejects(sendGuestReceipt(db, values, config, async () => { calls++; return Response.json({}, { status: 401 }) }, pause), /provider_rejected/)
 assert.equal(calls, 1)
 calls = 0
 await assert.rejects(sendGuestReceipt(db, values, config, async () => { calls++; return Response.json({}) }, pause), /delivery_unconfirmed/)
 assert.equal(calls, 3)
})

function actionHarness({ failSave = false, failEmail = false } = {}) {
 const events = [], logs = []
 const client = {}
 const modules = {
  "@/lib/supabase/server": { createServerSupabase: async () => client },
  "@/lib/cfp/service": { CFPError, parseGuestProposalInput,
   submitGuestProposal: async (db, input) => { assert.equal(db, client); assert.equal(input.email, "guest@example.test"); events.push("save"); if (failSave) throw new CFPError("guest_rate_limit"); return id },
   submitProposal: async () => { events.push("account-save"); return { id } },
  },
  "@/lib/cfp/receipt-email": { GuestReceiptEmailError, sendGuestReceipt: async (db, input, env) => { assert.equal(db, client); assert.equal(input.title, values.title); assert.equal(env.apiKey, config.apiKey); events.push("email"); if (failEmail) throw new GuestReceiptEmailError("provider_rejected"); return "sent" } },
 }
 const context = { exports: {}, process: { env: { RESEND_API_KEY: config.apiKey, RESEND_FROM_EMAIL: config.from } }, console: { error: (...args) => logs.push(args) }, require: name => { assert.ok(name in modules, name); return modules[name] } }
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/app/cfp/actions.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context)
 return { actions: context.exports, events, logs }
}
test("guest action sends only after saving; signed-in submission does not send a guest receipt", async () => {
 const h = actionHarness()
 const result = await h.actions.submitGuestCFP(values)
 assert.equal(result.success, true)
 assert.equal(result.receiptEmail, "sent")
 assert.deepEqual(h.events, ["save", "email"])
 await h.actions.submitCFP({})
 assert.deepEqual(h.events, ["save", "email", "account-save"])
})
test("invalid or rejected submissions never send mail", async () => {
 const h = actionHarness({ failSave: true })
 assert.equal((await h.actions.submitGuestCFP(values)).code, "guest_rate_limit")
 assert.deepEqual(h.events, ["save"])
 const invalid = actionHarness()
 assert.equal((await invalid.actions.submitGuestCFP({ ...values, email: "" })).code, "invalid_input")
 assert.deepEqual(invalid.events, [])
})
test("mail failure preserves submission success and logs no message content or credentials", async () => {
 const h = actionHarness({ failEmail: true })
 const result = await h.actions.submitGuestCFP(values)
 assert.equal(result.success, true)
 assert.equal(result.id, id)
 assert.equal(result.receiptEmail, "unavailable")
 assert.equal(h.logs.length, 1)
 assert.doesNotMatch(JSON.stringify(h.logs), /guest@example|test-secret|PostgreSQL/)
})
