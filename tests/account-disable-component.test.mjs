import assert from "node:assert/strict"
import { test } from "node:test"
import { component, environment, nodes } from "./helpers/ui-reliability-harness.mjs"
const tick = () => new Promise(resolve => setImmediate(resolve))
const text = node => Array.isArray(node) ? node.map(text).join("") : node && typeof node === "object" ? text(node.props?.children) : typeof node === "string" ? node : ""
const id = "11111111-1111-4111-8111-111111111111"
const target = "22222222-2222-4222-8222-222222222222"
const account = (id, role) => ({ id, role, fullName: id, email: "test@example.test", createdAt: "2026-12-29", disabledAt: null, authBanConfirmedAt: null })
function mount(disable) {
  const workspace = { accounts: [account(id,"admin"),account(target,"user")], total: 2, page: 1, pageSize: 20, adminCount: 1, currentUserId: id, history: [], disabledHistory: [] }
  const successes = [], calls = []
  const modules = {
    "next/link": { default: "Link" }, "sonner": { toast: { success: value => successes.push(value) } },
    "@/lib/i18n/provider": { useLocale: () => "en" },
    "@/app/admin/actions/accounts": { listAccounts: async () => ({ ok: true, data: structuredClone(workspace) }), updateAccountRole: async () => ({ok:true}), disableAccount: async input => { calls.push(input); return disable(workspace) } },
  }
  for (const name of ["Button", "Input", "Textarea", "Label", "Badge"]) modules[`@/components/ui/${name.toLowerCase()}`] = { [name]: name }
  modules["@/components/ui/dialog"] = Object.fromEntries(["Dialog","DialogContent","DialogDescription","DialogFooter","DialogHeader","DialogTitle"].map(name => [name,name]))
  const h = component("../../src/app/admin/accounts/page.tsx", "default", {}, environment(), modules)
  return { h, calls, successes, settle: async () => { await tick(); h.flush(); await tick(); h.flush() } }
}
const button = (h, label) => nodes(h.tree()).find(n => n.type === "Button" && text(n) === label)
test("disable requires a reason, blocks duplicate submissions and shows confirmed state", async t => {
  let finish
  const {h,calls,successes,settle} = mount(workspace => new Promise(resolve => { finish = () => {
    workspace.accounts[1].disabledAt = "2026-12-29"
    workspace.accounts[1].authBanConfirmedAt = "2026-12-29"
    resolve({ok:true})
  } }))
  t.after(h.unmount); await settle()
  const self = nodes(h.tree()).find(n => n.props?.["data-account-id"] === id)
  assert.equal(nodes(self).filter(n => n.type === "Button").length, 0)
  button(h,"Disable account").props.onClick(); h.flush()
  assert.equal(button(h,"Confirm disable").props.disabled, true)
  nodes(h.tree()).find(n => n.props?.id === "disable-account-reason").props.onChange({target:{value:"Suspicious activity"}}); h.flush()
  const submit = button(h,"Confirm disable").props.onClick
  submit(); submit(); h.flush(); await settle()
  assert.equal(calls.length,1)
  assert.equal(button(h,"Disabling...").props.disabled,true)
  finish(); await settle()
  assert.deepEqual(successes,["Account disabled"])
  assert.equal(button(h,"Disable account"),undefined)
  assert.equal(button(h,"Change role").props.disabled,true)
})
test("partial Auth failure retains the reason and offers retry without claiming success", async t => {
  const {h,successes,settle} = mount(workspace => {
    workspace.accounts[1].disabledAt = "2026-12-29"
    return {ok:false,code:"ban_pending"}
  })
  t.after(h.unmount); await settle()
  button(h,"Disable account").props.onClick(); h.flush()
  nodes(h.tree()).find(n => n.props?.id === "disable-account-reason").props.onChange({target:{value:"Suspicious activity"}}); h.flush()
  button(h,"Confirm disable").props.onClick(); await settle()
  assert.deepEqual(successes,[])
  assert.ok(text(h.tree()).includes("Access blocked · Pending"))
  assert.ok(text(h.tree()).includes("sign-in block is not yet confirmed"))
  assert.equal(nodes(h.tree()).find(n => n.props?.id === "disable-account-reason").props.value,"Suspicious activity")
  assert.ok(button(h,"Retry disable"))
})
