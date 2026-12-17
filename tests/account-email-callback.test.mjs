import assert from "node:assert/strict"
import { test } from "node:test"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import vm from "node:vm"
import ts from "typescript"
import * as redirects from "../src/lib/auth/redirect.ts"

const require = createRequire(import.meta.url)
const js = ts.transpileModule(readFileSync(new URL("../src/app/auth/callback/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
function route(auth) {
  const modules = { "next/server": require("next/server"), "@/lib/auth/redirect": redirects, "@/lib/supabase/server": { createServerSupabase: async () => ({ auth }) } }
  const context = { exports: {}, URL, require: name => modules[name] }
  vm.runInNewContext(js, context)
  return (path, origin = "https://conference.example", headers) => context.exports.GET(new Request(origin + path, { headers }))
}
test("recovery PKCE callback reaches reset page without losing its original internal destination", async () => {
  const get = route({ exchangeCodeForSession: async code => { assert.equal(code, "one-use-code"); return { data: { session: { access_token: "fixture" }, redirectType: "recovery" }, error: null } } })
  const response = await get("/auth/callback?code=one-use-code&next=%2Fcfp")
  assert.equal(response.headers.get("location"), "https://conference.example/auth/reset-password?redirect=%2Fcfp")
  assert.equal(response.headers.get("cache-control"), "no-store")
  assert.equal(response.headers.get("referrer-policy"), "no-referrer")
})
test("signup token-hash callback verifies only supported type and rejects external next", async () => {
  const get = route({ verifyOtp: async input => { assert.equal(input.type, "signup"); assert.equal(input.token_hash, "one-use-token"); return { data: { session: { access_token: "fixture" } }, error: null } } })
  const response = await get("/auth/callback?token_hash=one-use-token&type=signup&next=https%3A%2F%2Fevil.example")
  assert.equal(response.headers.get("location"), "https://conference.example/")
})
test("expired and missing recovery links cannot fall through to the reset form as success", async () => {
  const get = route({ exchangeCodeForSession: async () => ({ data: { session: null }, error: { code: "otp_expired" } }) })
  for (const query of ["code=expired&flow=recovery", "flow=recovery"]) {
    const response = await get("/auth/callback?" + query + "&next=%2Fcfp")
    assert.equal(response.headers.get("location"), "https://conference.example/auth/reset-password?error=auth_failed&redirect=%2Fcfp")
  }
})
test("unsupported email token types are never verified and failed signup callbacks retain safe destination", async () => {
  const get = route({ verifyOtp: async () => { throw Error("must not verify an unsupported type") } })
  const response = await get("/auth/callback?token_hash=token&type=email_change&next=%2Fcfp")
  assert.equal(response.headers.get("location"), "https://conference.example/auth/login?error=auth_failed&redirect=%2Fcfp")
})

test("a callback behind a reverse proxy redirects to the public host without the internal port", async () => {
  const get = route({})
  const response = await get("/auth/callback?next=%2Fregister", "https://0.0.0.0:3000", { Host: "conference.example" })
  assert.equal(response.headers.get("location"), "https://conference.example/auth/login?error=auth_failed&redirect=%2Fregister")
})

test("Google PKCE returns to the requested page; canceled authorization gets a Google-specific message", async () => {
  const get = route({ exchangeCodeForSession: async code => {
    assert.equal(code, "google-code")
    return { data: { session: { access_token: "fixture" } }, error: null }
  } })
  const success = await get("/auth/callback?flow=google&next=%2Fcfp&code=google-code")
  assert.equal(success.headers.get("location"), "https://conference.example/cfp")
  const canceled = await get("/auth/callback?flow=google&next=%2Fcfp&error=access_denied&error_description=upstream-details")
  assert.equal(canceled.headers.get("location"), "https://conference.example/auth/login?error=google_auth_failed&redirect=%2Fcfp")
})

for (const type of ["magiclink", "email"]) {
  test(`${type} token hash signs in and preserves the intended destination`, async () => {
    const get = route({ verifyOtp: async input => {
      assert.equal(input.type, type)
      assert.equal(input.token_hash, "one-use-token")
      return { data: { session: { access_token: "fixture" } }, error: null }
    } })
    const response = await get(`/auth/callback?token_hash=one-use-token&type=${type}&next=%2Fregister`)
    assert.equal(response.headers.get("location"), "https://conference.example/register")
  })
}
test("magic-link PKCE succeeds only with a session; expired links offer a retry", async () => {
  const get = route({ exchangeCodeForSession: async code => ({ data: { session: code === "valid" ? { access_token: "fixture" } : null }, error: null }) })
  assert.equal((await get("/auth/callback?code=valid&next=%2Fcfp")).headers.get("location"), "https://conference.example/cfp")
  assert.equal((await get("/auth/callback?code=expired&next=%2Fcfp")).headers.get("location"), "https://conference.example/auth/login?error=auth_failed&redirect=%2Fcfp")
})
