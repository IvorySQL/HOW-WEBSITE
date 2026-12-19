import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import { createHash } from "node:crypto"
import { test } from "node:test"
import ts from "typescript"
import { z } from "zod"
import { isSameOriginMutation } from "../src/lib/auth/request-origin.ts"
import * as shared from "../src/lib/email-notifications/shared.ts"

const publicOrigin = "https://conference.example"
const internalURL = "http://0.0.0.0:3000/api/admin/email-notifications"
const request = (headers = {}, url = internalURL) => new Request(url, { method: "POST", headers })

test("same-origin browser requests survive internal hosts and TLS termination", () => {
  assert.equal(isSameOriginMutation(request({ origin: publicOrigin, "sec-fetch-site": "same-origin" })), true)
  assert.equal(isSameOriginMutation(request({ origin: "https://preview.example", "sec-fetch-site": "same-origin" }), publicOrigin), true)
})
test("clients without Fetch Metadata must match the public host or configured origin exactly", () => {
  assert.equal(isSameOriginMutation(request({ origin: "http://conference.example", host: "conference.example" })), true)
  assert.equal(isSameOriginMutation(request({ origin: publicOrigin }), publicOrigin), true)
  assert.equal(isSameOriginMutation(request({ origin: "http://localhost:3000" }, "http://localhost:3000/api/admin/email-notifications")), true)
  assert.equal(isSameOriginMutation(request({ origin: "https://other.example" }), publicOrigin), false)
})
test("cross-site, sibling-site, missing, opaque and forged forwarded origins remain blocked", () => {
  for (const site of ["same-site", "cross-site", "none"]) {
    assert.equal(isSameOriginMutation(request({ origin: publicOrigin, "sec-fetch-site": site }), publicOrigin), false)
  }
  for (const origin of ["null", "not-a-url", "https://conference.example/path", "https://user@conference.example", "data:text/plain,x"]) {
    assert.equal(isSameOriginMutation(request({ origin, "sec-fetch-site": "same-origin" }), publicOrigin), false)
  }
  assert.equal(isSameOriginMutation(request({ "sec-fetch-site": "same-origin" }), publicOrigin), false)
  assert.equal(isSameOriginMutation(request({ origin: "https://attacker.example", "x-forwarded-host": "attacker.example", "x-forwarded-proto": "https" }), publicOrigin), false)
})

class AdminAuthorizationError extends Error {}
function loadRoute(authorized = true) {
  let authChecks = 0
  const modules = {
    "node:crypto": { createHash }, zod: { z },
    "@/lib/auth/require-admin": { AdminAuthorizationError, requireAdmin: async () => { authChecks++; if (!authorized) throw new AdminAuthorizationError(); return "admin" } },
    "@/lib/auth/request-origin": { isSameOriginMutation },
    "@/lib/supabase/server": { createServerSupabase: async () => ({ rpc: () => { throw new Error("Preview must not reserve a send") } }) },
    "@/lib/admin/proposals": { loadAdminProposals: async () => [
      { id: "s1", title: "First session", status: "approved", user_id: "u1", account_email: "primary@example.test", profiles: { full_name: "Primary" }, co_speakers: [{ name: "Co", email: "co@example.test" }] },
      { id: "s2", title: "Second session", status: "approved", user_id: null, guest_email: "guest@example.test", proposal_details: { full_name: "Guest" } },
    ] },
    "@/lib/seo/metadata": { siteOrigin: () => publicOrigin },
    "@/lib/email-notifications/shared": shared,
    "@/lib/email-notifications/delivery": { EmailDeliveryError: class extends Error {}, deliverEmailJob: () => { throw new Error("Preview must not send email") } },
  }
  const js = ts.transpileModule(readFileSync(new URL("../src/app/api/admin/email-notifications/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const context = { exports: {}, URL, Response, process: { env: { SITE_URL: publicOrigin, RESEND_API_KEY: "test-key", RESEND_FROM_EMAIL: "HOW <hello@example.test>" } }, require: name => { assert.ok(name in modules, name); return modules[name] } }
  vm.runInNewContext(js, context)
  return { POST: context.exports.POST, authChecks: () => authChecks }
}
function previewRequest(site = "same-origin") {
  return new Request(internalURL, { method: "POST", headers: { origin: publicOrigin, "sec-fetch-site": site, "content-type": "application/json" }, body: JSON.stringify({
    action: "preview", draft: { filter: { audience: "approved", query: "" }, ids: ["s1:0", "s1:1", "s2:0"], subject: "Update: {title}", body: "Hi {name}, {email}: {title}" },
  }) })
}
test("real preview handler personalizes multiple recipients behind a reverse proxy without sending", async () => {
  const route = loadRoute()
  const response = await route.POST(previewRequest())
  assert.equal(response.status, 200)
  const result = await response.json()
  assert.equal(result.rows.length, 3)
  assert.deepEqual(result.rows.map(row => row.text), ["Hi Primary, primary@example.test: First session", "Hi Co, co@example.test: First session", "Hi Guest, guest@example.test: Second session"])
  assert.equal(result.token.length, 64)
  assert.equal(route.authChecks(), 1)
})
test("preview still requires admin authorization and distinguishes origin rejection", async () => {
  const denied = await loadRoute(false).POST(previewRequest())
  assert.equal(denied.status, 403)
  assert.deepEqual(await denied.json(), { error: "EMAIL_FORBIDDEN" })
  const route = loadRoute()
  const crossSite = await route.POST(previewRequest("cross-site"))
  assert.equal(crossSite.status, 403)
  assert.deepEqual(await crossSite.json(), { error: "EMAIL_ORIGIN_FORBIDDEN" })
  assert.equal(route.authChecks(), 0)
})
