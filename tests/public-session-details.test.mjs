import assert from "node:assert/strict"
import { test } from "node:test"
import { createClient } from "@supabase/supabase-js"
import { loadPublishedSession, sessionHref } from "../src/lib/content/session-details.ts"
const id = "ac98746e-6119-4a8c-8c59-b1827ce26311"
function client(fetch) {
 return createClient("https://db.example.test", "test-key", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch } })
}
test("session details read only the published session and published primary speaker", async () => {
 const detail = { id, title: "Talk", speaker: { name: "Primary" }, co_speakers: [{ name: "Co" }], slides_url: "https://example.test/slides.pdf" }
 const result = await loadPublishedSession(client(input => {
  const url = new URL(input)
  assert.equal(url.pathname, "/rest/v1/published_sessions")
  assert.equal(url.searchParams.get("id"), `eq.${id}`)
  assert.equal(url.searchParams.get("select"), "*,speaker:published_speakers!inner(*)")
  return Response.json(detail)
 }), id)
 assert.deepEqual(result, { status: "ready", data: detail })
 assert.equal(sessionHref(id), `/sessions/${id}`)
})
test("unpublished and invalid session IDs are missing; database errors stay distinct", async () => {
 assert.deepEqual(await loadPublishedSession(client(() => Response.json(null)), id), { status: "empty" })
 assert.deepEqual(await loadPublishedSession(client(() => { throw new Error("must not query") }), "bad-id"), { status: "empty" })
 assert.equal((await loadPublishedSession(client(() => Response.json({ message: "unavailable" }, { status: 503 })), id)).status, "error")
})
