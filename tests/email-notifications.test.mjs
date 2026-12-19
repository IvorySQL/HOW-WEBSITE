import assert from "node:assert/strict"
import { test } from "node:test"
import { sessionRecipients, renderTemplate, renderEmails, emailTemplate, emailDraftSchema, emailAudiences } from "../src/lib/email-notifications/shared.ts"
import { deliverEmailJob } from "../src/lib/email-notifications/delivery.ts"

const session = { id: "s1", title: "Postgres {name}", status: "approved", user_id: "user1", account_email: "primary@example.test", profiles: { full_name: "Primary" }, co_speakers: [{ name: "Co", email: "co@example.test" }] }
const filter = { audience: "approved", query: "" }
const recipients = () => sessionRecipients([session], filter, "https://conference.example")
const draft = () => ({ filter, ids: ["s1:0", "s1:1"], subject: "Decision: {title}", body: "Hi {name}, {email}\n{profile}" })
const makeJob = (count = 2) => ({ id: "job1", status: "sending", provider_ids: [], payload: { from: "HOW <hello@example.test>", rows: Array.from({ length: count }, (_, i) => ({ ...recipients()[0], id: `s${i}:0`, subject: "Hello", text: "Body" })) } })

test("session recipients include registered primary, co-speakers, guests, and repeated speakers across sessions", () => {
 const rows = sessionRecipients([session, { ...session, id: "s2", user_id: null, guest_email: "guest@example.test" }], filter, "https://conference.example")
 assert.equal(rows.length, 4)
 assert.deepEqual(rows.map(row => row.role), ["primary", "co", "guest", "co"])
 assert.equal(new Set(rows.map(row => row.id)).size, 4)
 assert.equal(rows[2].email, "guest@example.test")
 assert.equal(rows[3].email, rows[1].email)
 assert.equal(rows[0].profile, "https://conference.example/profile")
})
test("all five statuses filter independently, and queries match speaker or session", () => {
 const sessions = emailAudiences.filter(a => a !== "all").map(status => ({ ...session, id: status, status }))
 for (const audience of emailAudiences) {
  const rows = sessionRecipients(sessions, { audience, query: "" }, "https://conference.example")
  assert.equal(rows.length, audience === "all" ? 10 : 2)
  if (audience !== "all") assert.ok(rows.every(row => row.status === audience))
 }
 assert.equal(sessionRecipients([session], { ...filter, query: "co@example" }, "https://conference.example").length, 1)
 assert.equal(sessionRecipients([session], { ...filter, query: "postgres" }, "https://conference.example").length, 2)
})
test("missing or invalid addresses stay visible but cannot be sent", () => {
 const rows = sessionRecipients([{ ...session, account_email: null }, { ...session, id: "s2", user_id: null, guest_email: "invalid" }], filter, "https://conference.example")
 assert.equal(rows[0].email, null)
 assert.equal(rows[2].email, null)
 assert.throws(() => renderEmails(draft(), rows), /EMAIL_RECIPIENTS_CHANGED/)
})
test("placeholders render once without interpreting braces from submitted content", () => {
 const row = recipients()[0]
 assert.equal(renderTemplate("{title} / {name} / {email} / {profile}", row), "Postgres {name} / Primary / primary@example.test / https://conference.example/profile")
 assert.throws(() => renderTemplate("{unknown}", row), /EMAIL_UNKNOWN_PLACEHOLDER/)
 assert.equal(renderEmails(draft(), recipients())[0].text, "Hi Primary, primary@example.test\nhttps://conference.example/profile")
 assert.throws(() => renderEmails({ ...draft(), ids: ["deleted:0"] }, recipients()), /EMAIL_RECIPIENTS_CHANGED/)
})
test("localized status templates personalize subject and body", () => {
 for (const audience of emailAudiences) for (const zh of [true, false]) {
  const template = emailTemplate(audience, zh)
  assert.ok(template.subject.includes("{title}"))
  assert.ok(template.body.includes("{profile}"))
  assert.doesNotThrow(() => renderTemplate(template.body, recipients()[0]))
 }
 assert.equal(emailDraftSchema.safeParse({ ...draft(), ids: ["s1:0", "s1:0"] }).success, false)
 assert.equal(emailDraftSchema.safeParse({ ...draft(), subject: "Subject\nBcc: attacker@example.test" }).success, false)
})
test("Resend gets individual messages and stable idempotency keys; sent jobs are never resent", async () => {
 const job = makeJob()
 const calls = []
 const checkpoint = async (ids, status) => ({ ...job, provider_ids: ids, status })
 const fetcher = async (url, init) => {
  calls.push(init)
  assert.equal(url, "https://api.resend.com/emails/batch")
  assert.deepEqual(JSON.parse(init.body).map(row => row.to), [["primary@example.test"], ["primary@example.test"]])
  return Response.json({ data: [{ id: "r1" }, { id: "r2" }] })
 }
 const sent = await deliverEmailJob(job, "secret", checkpoint, fetcher)
 assert.equal(sent.status, "sent")
 assert.equal(calls[0].headers["Idempotency-Key"], "how-notifications/job1/0")
 await deliverEmailJob(sent, "secret", checkpoint, fetcher)
 assert.equal(calls.length, 1)
})
test("partial failures retain accepted batches and retry only the remainder", async () => {
 const original = makeJob(101)
 let saved = original
 const keys = []
 const checkpoint = async (ids, status, error) => saved = { ...saved, provider_ids: ids, status, error }
 const fetcher = async (_, init) => {
  keys.push(init.headers["Idempotency-Key"])
  return keys.length === 1 ? Response.json({ data: Array.from({ length: 100 }, (_, i) => ({ id: `r${i}` })) }) : Response.json({ message: "rate limit" }, { status: 429 })
 }
 await assert.rejects(deliverEmailJob(original, "secret", checkpoint, fetcher), /EMAIL_RATE_LIMITED/)
 assert.equal(saved.status, "retryable")
 assert.equal(saved.provider_ids.length, 100)
 const result = await deliverEmailJob(saved, "secret", checkpoint, async (_, init) => {
  assert.equal(init.headers["Idempotency-Key"], keys[1])
  assert.equal(JSON.parse(init.body).length, 1)
  return Response.json({ data: [{ id: "r100" }] })
 })
 assert.equal(result.provider_ids.length, 101)
 assert.equal(result.status, "sent")
})
test("ambiguous network errors retain a retryable job and never record success", async () => {
 const job = makeJob()
 let saved
 await assert.rejects(deliverEmailJob(job, "secret", async (ids, status, error) => saved = { ...job, provider_ids: ids, status, error }, async () => { throw new Error("timeout") }), /EMAIL_DELIVERY_UNCONFIRMED/)
 assert.equal(saved.status, "retryable")
 assert.equal(saved.provider_ids.length, 0)
})
test("acknowledged provider ids survive a failed database write and can be finalized without sending again", async () => {
 const job = makeJob(1)
 let saved, attempts = 0
 await assert.rejects(deliverEmailJob(job, "secret", async (ids, status) => {
  if (++attempts === 1) throw new Error("database temporarily unavailable")
  return saved = { ...job, provider_ids: ids, status }
 }, async () => Response.json({ data: [{ id: "r1" }] })), /EMAIL_DELIVERY_UNCONFIRMED/)
 assert.deepEqual(saved.provider_ids, ["r1"])
 const sent = await deliverEmailJob(saved, "secret", async (ids, status) => ({ ...saved, provider_ids: ids, status }), () => { throw new Error("must not resend") })
 assert.equal(sent.status, "sent")
})
