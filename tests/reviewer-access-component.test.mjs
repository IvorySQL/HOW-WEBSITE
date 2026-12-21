import assert from "node:assert/strict"
import { test } from "node:test"
import { component, environment, nodes } from "./helpers/ui-reliability-harness.mjs"
const tick = () => new Promise(resolve => setImmediate(resolve))

function layout(role, pathname = "/admin/evaluation") {
  const env = environment(), redirects = []
  let listener
  const router = { push: value => redirects.push(value), replace: value => redirects.push(value) }
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "reviewer" } } }), onAuthStateChange: callback => { listener = callback; return { data: { subscription: { unsubscribe() {} } } } } },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { role } }) }) }) }),
  }
  env.globals.setTimeout = setTimeout; env.globals.clearTimeout = clearTimeout
  const h = component("../../src/app/admin/layout.tsx", "default", { children: "Protected content" }, env, {
    "@/lib/i18n/provider": { useLocale: () => "en" }, "@/lib/utils": { isMockMode: () => false },
    "next/navigation": { usePathname: () => pathname, useRouter: () => router },
    "@/lib/supabase/client": { createClient: () => client },
    "@/lib/i18n/translations": { common: { loading: { en: "Loading" } } },
    "@/components/admin/navigation": { AdminNavigation: "AdminNavigation" },
  })
  return { h, redirects, tokenRefresh: () => listener("TOKEN_REFRESHED", { user: { id: "reviewer" } }) }
}

test("reviewer layout admits Evaluation and hides protected pages before redirecting", async () => {
  for (const pathname of ["/admin/evaluation", "/admin/accounts", "/admin/sessions"]) {
    const { h, redirects } = layout("reviewer", pathname)
    assert.equal(nodes(h.tree()).some(node => node.type === "AdminNavigation"), false)
    await tick(); h.flush()
    const nav = nodes(h.tree()).find(node => node.type === "AdminNavigation")
    if (pathname === "/admin/evaluation") {
      assert.equal(nav.props.role, "reviewer")
      assert.equal(redirects.length, 0)
    } else { assert.equal(nav, undefined); assert.deepEqual(redirects, ["/admin/evaluation"]) }
    h.unmount()
  }
})

test("same-account token refresh preserves the mounted evaluation form", async () => {
  const { h, tokenRefresh } = layout("reviewer")
  await tick(); h.flush()
  tokenRefresh(); h.flush()
  assert.ok(nodes(h.tree()).some(node => node.type === "main"))
  h.unmount()
})

test("regular users cannot render the Evaluation workspace", async () => {
  const { h, redirects } = layout("user")
  await tick(); h.flush()
  assert.equal(nodes(h.tree()).some(node => node.type === "main"), false)
  assert.deepEqual(redirects, ["/"])
  h.unmount()
})
