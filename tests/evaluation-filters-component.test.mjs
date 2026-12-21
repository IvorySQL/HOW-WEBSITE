import assert from "node:assert/strict"
import { test } from "node:test"
import { component, environment, nodes } from "./helpers/ui-reliability-harness.mjs"
import { cfp } from "../src/lib/i18n/translations.ts"
import { cfpSessionTypes } from "../src/lib/cfp/settings.ts"
const tick = () => new Promise(resolve => setImmediate(resolve))
const text = node => Array.isArray(node) ? node.map(text).join("") : node && typeof node === "object" ? text(node.props?.children) : typeof node === "string" ? node : ""
const id = "11111111-1111-4111-8111-111111111111"
const proposal = { id, title: "Pending", titleZh: null, abstract: "Abstract", abstractZh: null, type: "talk", duration: 30, outline: null, speaker: "Speaker", bio: null, average: null, ratings: 0, evaluations: 0, reviews: [] }
function mount(reply) {
  const calls = []
  const h = component("../../src/app/admin/evaluation/page.tsx", "default", {}, environment(), {
    "@/lib/i18n/provider": { useLocale: () => "en" },
    "@/lib/i18n/translations": { cfp }, "@/lib/cfp/settings": { cfpSessionTypes },
    "@/components/ui/button": { Button: "Button" }, "@/components/ui/textarea": { Textarea: "Textarea" },
    "@/components/admin/evaluation-score": { EvaluationScoreBadge: "EvaluationScoreBadge" },
    "./actions": { listEvaluations: async (page, filters) => {
      calls.push({ page, filters: { ...filters } })
      return reply ? reply(page, filters) : { ok: true, data: { proposals: [proposal], total: 25, page, pageSize: 20, currentUserId: id } }
    }, submitEvaluation: async () => ({ ok: true }) },
  })
  return { h, calls, settle: async () => { await tick(); h.flush(); await tick(); h.flush() } }
}
test("filters combine, reset pagination and remain active when an evaluation is saved", async t => {
  const { h, calls, settle } = mount(); t.after(h.unmount)
  await settle()
  const select = name => nodes(h.tree()).find(node => node.props?.id === name)
  assert.deepEqual(calls.at(-1), { page: 1, filters: { reviewStatus: "all", type: "all", duration: null } })
  nodes(h.tree()).find(node => node.type === "Button" && text(node) === "Next").props.onClick()
  h.flush(); await settle()
  assert.equal(calls.at(-1).page, 2)
  const oldOnSaved = nodes(h.tree()).find(node => typeof node.type === "function").props.onSaved
  for (const [name, value] of [["evaluation-review-status", "unreviewed"], ["evaluation-type", "workshop"], ["evaluation-duration", "45"]]) {
    select(name).props.onChange({ target: { value } }); h.flush(); await settle()
  }
  const expected = { page: 1, filters: { reviewStatus: "unreviewed", type: "workshop", duration: 45 } }
  assert.deepEqual(calls.at(-1), expected)
  await oldOnSaved(); h.flush()
  assert.deepEqual(calls.at(-1), expected, "A late save must refresh the current filters")
  select("evaluation-duration").props.onChange({ target: { value: "all" } }); h.flush(); await settle()
  assert.equal(calls.at(-1).filters.duration, null)
})
test("a late response from old filters cannot replace the filtered list", async t => {
  let resolveOld
  const { h, settle } = mount((_page, filters) => filters.type === "all"
    ? new Promise(resolve => { resolveOld = resolve })
    : { ok: true, data: { proposals: [], total: 0, page: 1, pageSize: 20, currentUserId: id } })
  t.after(h.unmount)
  await settle()
  nodes(h.tree()).find(node => node.props?.id === "evaluation-type").props.onChange({ target: { value: "lightning" } })
  h.flush(); await settle()
  assert.ok(text(h.tree()).includes("No pending proposals match these filters."))
  resolveOld({ ok: true, data: { proposals: [proposal], total: 1, page: 1, pageSize: 20, currentUserId: id } })
  await settle()
  assert.equal(nodes(h.tree()).some(node => typeof node.type === "function"), false)
})
