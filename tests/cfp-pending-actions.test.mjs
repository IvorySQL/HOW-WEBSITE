import assert from "node:assert/strict"
import { test } from "node:test"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import ts from "typescript"
import * as settings from "../src/lib/cfp/settings.ts"
import { cfpErrors } from "../src/lib/cfp/messages.ts"
import { nodes, text } from "./helpers/mount-account-screen.mjs"
const js = ts.transpileModule(readFileSync(new URL("../src/components/cfp/pending-proposal-actions.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
const proposal = { id: "proposal", title: "Title", abstract: "Abstract", type: "talk", duration: 30, status: "pending", updated_at: "version", withdrawn_at: null }
function mount({ row = proposal, action = async () => ({ success: true, data: { ...proposal, withdrawn_at: "now" } }) } = {}) {
  const slots = [], cleanups = [], saved = [], calls = []
  let index = 0, tree
  const modules = {
    react: {
      useState(initial) { const at = index++; if (!(at in slots)) slots[at] = initial; return [slots[at], value => { slots[at] = value }] },
      useRef(initial) { const at = index++; return slots[at] ??= { current: initial } },
      useEffect(fn) { const at = index++; if (!(at in slots)) { slots[at] = true; cleanups.push(fn()) } },
    },
    "react/jsx-runtime": { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    "@/lib/cfp/settings": settings, "@/lib/cfp/messages": { cfpErrors },
    "@/app/cfp/actions": { manageCFP: async (...args) => { calls.push(args); return action(...args) } },
    sonner: { toast: { success() {} } },
  }
  const context = { exports: {}, FormData: class { constructor(form) { this.form = form } get(key) { return this.form[key] ?? null } }, require: name => modules[name] ?? new Proxy({}, { get: (_t, key) => key }) }
  vm.runInNewContext(js, context)
  function render() { index = 0; tree = context.exports.PendingProposalActions({ proposal: row, ownerId: "owner", locale: "en", onSaved: value => saved.push(value) }); return tree }
  render()
  return { render, saved, calls, nodes: () => nodes(tree), unmount: () => cleanups.forEach(fn => fn?.()), button(label) { return nodes(tree).find(node => node.type === "Button" && text(node) === label) }, async flush() { await new Promise(resolve => setImmediate(resolve)); render() } }
}
test("actions are available only for active pending proposals", () => {
  assert.ok(mount().button("Edit proposal"))
  for (const row of [ ...["approved", "confirmed", "rejected", "waitlisted"].map(status => ({ ...proposal, status })), { ...proposal, withdrawn_at: "now" } ]) assert.equal(mount({ row }).nodes().length, 0)
})
test("withdrawal requires explicit confirmation and prevents duplicate requests", async () => {
  let resolve
  const h = mount({ action: () => new Promise(done => { resolve = done }) })
  h.button("Withdraw proposal").props.onClick(); h.render()
  assert.equal(h.calls.length, 0)
  const form = h.nodes().find(node => node.type === "form")
  const event = { preventDefault() {}, currentTarget: {} }
  form.props.onSubmit(event); form.props.onSubmit(event); h.render()
  assert.equal(h.calls.length, 1)
  assert.equal(h.calls[0][1], true)
  assert.equal(h.calls[0][0].expectedUpdatedAt, "version")
  assert.ok(h.button("Saving…").props.disabled)
  resolve({ success: true, data: { ...proposal, withdrawn_at: "now" } }); await h.flush()
  assert.equal(h.saved.length, 1)
})
test("failed edits preserve the dialog and report review conflicts", async () => {
  const h = mount({ action: async () => ({ success: false, code: "proposal_changed" }) })
  h.button("Edit proposal").props.onClick(); h.render()
  h.nodes().find(node => node.type === "form").props.onSubmit({ preventDefault() {}, currentTarget: { title: "Edited", abstract: "Abstract" } })
  await h.flush()
  assert.equal(h.calls[0][0].title, "Edited")
  assert.equal(h.saved.length, 0)
  assert.ok(h.nodes().find(node => node.props?.role === "alert" && text(node).includes("no longer pending")))
  assert.equal(h.nodes().find(node => node.type === "Dialog").props.open, true)
})
test("late success after unmount cannot update another account's screen", async () => {
  let resolve
  const h = mount({ action: () => new Promise(done => { resolve = done }) })
  h.button("Withdraw proposal").props.onClick(); h.render()
  h.nodes().find(node => node.type === "form").props.onSubmit({ preventDefault() {}, currentTarget: {} })
  h.unmount(); resolve({ success: true, data: proposal }); await h.flush()
  assert.equal(h.saved.length, 0)
})
