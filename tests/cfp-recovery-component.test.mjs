import assert from "node:assert/strict"
import { test } from "node:test"
import { readFileSync } from "node:fs"
import { randomUUID } from "node:crypto"
import vm from "node:vm"
import ts from "typescript"
import { cfp, common } from "../src/lib/i18n/translations.ts"
import { cfpErrors } from "../src/lib/cfp/messages.ts"
import { CFPError, parseGuestProposalInput, parseProposalInput } from "../src/lib/cfp/service.ts"
import { cfpDurationOptions, getCFPGuide, getCFPState, parseCFPSettings } from "../src/lib/cfp/settings.ts"
import { AccountRequestError, prepareAccountRequest } from "../src/lib/auth/prepare-account-request.ts"
import { watchAuthUser } from "../src/lib/auth/watch-auth-user.ts"

const source = readFileSync(new URL("../src/app/cfp/page.tsx", import.meta.url), "utf8")
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
const beforeDeadline = Date.parse("2027-04-01T15:59:59.000Z")
const afterDeadline = Date.parse("2027-04-01T16:00:00.000Z")
const user = { id: "11111111-1111-4111-8111-111111111111" }
const flush = () => new Promise(resolve => setImmediate(resolve))
function nodes(tree) {
  if (Array.isArray(tree)) return tree.flatMap(nodes)
  return tree && typeof tree === "object" ? [tree, ...nodes(tree.props?.children)] : []
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join("")
  return tree && typeof tree === "object" ? text(tree.props?.children) : typeof tree === "string" ? tree : ""
}

function mount({ guest = false, loseFirst = true, storage = new Map(), speaker = null } = {}) {
  const states = [], refs = [], effects = [], transitions = [], calls = []
  const jumps = []
  let stateIndex = 0, refIndex = 0, now = beforeDeadline, initial = true
  const policy = parseCFPSettings({ cfp_deadline: "2027-04-01", cfp_intro: "Suggested topics for testing" })
  const owner = guest ? null : user
  function submit(values) {
    calls.push(values)
    if (loseFirst && calls.length === 1) { now = afterDeadline; throw new Error("committed response lost") }
    return values.requestId
  }
  const react = {
    useState(value) {
      const index = stateIndex++
      if (!(index in states)) states[index] = value
      return [states[index], next => { states[index] = typeof next === "function" ? next(states[index]) : next }]
    },
    useRef(value) { const index = refIndex++; return refs[index] ??= { current: value } },
    useEffect(effect) { if (initial) effects.push(effect) },
    startTransition(callback) { transitions.push(callback()) },
  }
  const modules = {
    react,
    "react/jsx-runtime": { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    "@/lib/i18n/provider": { useLocale: () => "en" },
    "@/lib/i18n/translations": { cfp, common },
    "@/lib/cfp/messages": { cfpErrors },
    "@/lib/auth/prepare-account-request": { AccountRequestError, prepareAccountRequest },
    "@/lib/auth/watch-auth-user": { watchAuthUser },
    "@/lib/cfp/settings": { cfpDurationOptions, getCFPState: policy => getCFPState(policy, now), getCFPGuide },
    "@/components/content/cfp-policy-summary": { CFPPolicyStatus: "CFPPolicyStatus", CFPPolicyGuide: "CFPPolicyGuide", cfpGuideId: "cfp-guide" },
    "next/image": { default: "Image" },
    "@/lib/cfp/guest-photo": { prepareGuestPhoto: async () => "/9j/AQL/2Q==" },
    "@/lib/cfp/service": { CFPError, parseProposalInput, parseGuestProposalInput,
      ownedProposalPhoto: () => true,
      uploadProposalPhoto: async () => "https://db.example.test/new-photo.jpg",
      loadCFPData: async () => ({ user: owner, sessions: [], policy, speaker }) },
    "@/lib/supabase/client": { createClient: () => ({ auth: { getUser: async () => ({ data: { user: owner }, error: null }), getSession: async () => ({ data: { session: owner ? { user: owner } : null }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } }) },
    "./actions": {
      submitCFP: async values => ({ success: true, data: { id: submit(values), title: "Original proposal", title_zh: null, abstract: "Original abstract", abstract_zh: null, duration: 30, type: "talk", status: "pending" } }),
      submitGuestCFP: async values => ({ success: true, id: submit(values) }),
    },
    sonner: { toast: { success() {} } },
  }
  const window = new EventTarget()
  const context = { exports: {}, window, crypto: { randomUUID }, document: { getElementById(id) {
    return { focus() { jumps.push(["focus", id]) }, scrollIntoView() { jumps.push(["scroll", id]) } }
  } }, sessionStorage: {
    getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key),
  }, require: name => modules[name] ?? new Proxy({}, { get: (_target, key) => key }) }
  vm.runInNewContext(js, context)
  const render = () => { stateIndex = refIndex = 0; const tree = context.exports.default(); initial = false; return tree }
  render(); effects.forEach(effect => effect())
  return { render, calls, jumps, openFromMenu: () => window.dispatchEvent(new Event("how:cfp:new-proposal")), settle: async () => { await Promise.all(transitions); await flush() } }
}

test("registered speaker details and photo start from the profile and submit edited values", async () => {
  const speaker = { full_name: "Profile Name", company: "Profile Company", position: "Engineer", bio: "English bio", bio_zh: "中文简介", avatar_url: "https://db.example.test/profile.jpg" }
  const h = mount({ loseFirst: false, speaker })
  await h.settle()
  let tree = h.render()
  for (const [id, value] of [["cfp-full_name", speaker.full_name], ["cfp-company", speaker.company], ["cfp-position", speaker.position], ["cfp-bio", speaker.bio]]) {
    assert.equal(nodes(tree).find(node => node.props.id === id).props.value, value)
  }
  assert.equal(nodes(tree).find(node => node.type === "Image").props.src, speaker.avatar_url)
  nodes(tree).find(node => node.props.id === "cfp-language").props.onChange({ target: { value: "zh" } })
  assert.equal(nodes(h.render()).find(node => node.props.id === "cfp-bio").props.value, speaker.bio_zh)
  await fill(h)
  tree = h.render()
  nodes(tree).find(node => node.type === "form").props.onSubmit({ preventDefault() {} })
  await h.settle()
  assert.equal(h.calls[0].proposalDetails.full_name, "QA Speaker")
  assert.equal(h.calls[0].proposalDetails.photo_url, speaker.avatar_url)
})

for (const guest of [false, true]) test(`${guest ? "guest" : "registered"} speaker can preview and remove an uploaded photo`, async () => {
  const h = mount({ guest, loseFirst: false })
  await h.settle()
  nodes(h.render()).find(node => node.props.id === "cfp-photo").props.onChange({ target: { files: [{}], value: "photo.jpg" } })
  await h.settle()
  const tree = h.render()
  assert.equal(nodes(tree).find(node => node.type === "Image").props.src, guest ? "data:image/jpeg;base64,/9j/AQL/2Q==" : "https://db.example.test/new-photo.jpg")
  nodes(tree).find(node => node.type === "Button" && text(node).includes("Remove photo")).props.onClick()
  assert.equal(nodes(h.render()).some(node => node.type === "Image"), false)
})

async function fill(h, guest = false) {
  await h.settle()
  const tree = h.render()
  nodes(tree).find(node => node.type === "Input" && node.props.id === "title").props.onChange({ target: { value: "Original proposal" } })
  nodes(tree).find(node => node.type === "Textarea" && node.props.id === "abstract").props.onChange({ target: { value: "Original abstract" } })
  for (const [id,value] of [["cfp-full_name","QA Speaker"],["cfp-company","Community"],["cfp-position","Developer"],["cfp-bio","QA biography"],["cfp-outline","First, then last"]]) {
    nodes(tree).find(node => node.props?.id === id).props.onChange({ target: { value } })
  }
  if (guest) {
    nodes(tree).find(node => node.props?.id === "cfp-guest-email").props.onChange({ target: { value: "speaker@example.test" } })
    nodes(tree).find(node => node.props?.id === "cfp-guest-privacy").props.onChange(true)
  }
}

test("a committed response lost across the CFP deadline remains recoverable from the page", async () => {
  const h = mount()
  await fill(h)
  let tree = h.render()
  nodes(tree).find(node => node.type === "form").props.onSubmit({ preventDefault() {} })
  await h.settle()
  tree = h.render()
  assert.equal(nodes(tree).some(node => node.type === "form"), false)
  assert.ok(!text(tree).includes("Back to the submission form"))
  assert.ok(!text(tree).includes("Proposal submitted successfully"))
  const recovery = nodes(tree).find(node => node.type === "Button" && text(node).includes("Check last submission"))
  assert.ok(recovery, "Closing the form must retain a result-recovery command")
  recovery.props.onClick({ preventDefault() {} })
  await h.settle()
  tree = h.render()
  assert.equal(h.calls.length, 2)
  assert.equal(h.calls[1].requestId, h.calls[0].requestId)
  assert.equal(h.calls[1].title, "Original proposal")
  assert.equal(h.calls[1].expectedUserId, user.id)
  assert.ok(text(tree).includes(h.calls[0].requestId))
  assert.equal(nodes(tree).filter(node => node.type === "h3" && text(node) === "Original proposal").length, 1)
})

test("the open CFP puts the form before the long guide, with a shortcut above the form", async () => {
  const h = mount({ guest: true })
  await h.settle()
  const page = nodes(h.render())
  const status = page.findIndex(node => node.type === "CFPPolicyStatus")
  const guideLink = page.findIndex(node => node.type === "a" && node.props.href === "#cfp-guide")
  const form = page.findIndex(node => node.type === "form")
  const guide = page.findIndex(node => node.type === "CFPPolicyGuide")
  assert.ok(status >= 0 && status < form)
  assert.ok(guideLink >= 0 && guideLink < form)
  assert.ok(guide > form)
})

test("returning from the guide selects the new proposal tab and keeps the entered title", async () => {
  const h = mount()
  await fill(h)
  nodes(h.render()).find(node => node.type === "Tabs").props.onValueChange("submissions")
  const jump = nodes(h.render()).find(node => node.type === "Button" && text(node).includes("Back to the submission form"))
  assert.ok(jump)
  jump.props.onClick()
  const tabs = nodes(h.render()).find(node => node.type === "Tabs")
  assert.equal(tabs.props.value, "new")
  assert.equal(tabs.props.id, jump.props["aria-controls"])
  assert.deepEqual(h.jumps, [["focus", tabs.props.id], ["scroll", tabs.props.id]])
  assert.equal(nodes(h.render()).find(node => node.props.id === "title").props.value, "Original proposal")
})

test("guest success locks the old form and keeps a reference across a refresh in the same tab", async () => {
  const storage = new Map()
  const h = mount({ guest: true, loseFirst: false, storage })
  await fill(h, true)
  const form = nodes(h.render()).find(node => node.type === "form")
  form.props.onSubmit({ preventDefault() {} })
  form.props.onSubmit({ preventDefault() {} })
  await h.settle()
  assert.equal(h.calls.length, 1)
  let tree = h.render()
  assert.equal(nodes(tree).some(node => node.type === "form"), false)
  assert.ok(text(tree).includes(h.calls[0].requestId))
  const refreshed = mount({ guest: true, storage })
  await refreshed.settle()
  tree = refreshed.render()
  assert.equal(nodes(tree).some(node => node.type === "form"), false)
  nodes(tree).find(node => node.type === "Button" && text(node).includes("Submit another proposal")).props.onClick()
  assert.equal(nodes(refreshed.render()).some(node => node.type === "form"), true)
})

test("a guest can check and recover the same proposal even when the CFP has just closed", async () => {
  const h = mount({ guest: true })
  await fill(h, true)
  nodes(h.render()).find(node => node.type === "form").props.onSubmit({ preventDefault() {} })
  await h.settle()
  const recovery = nodes(h.render()).find(node => node.type === "Button" && text(node).includes("Check last submission"))
  assert.ok(recovery)
  recovery.props.onClick({ preventDefault() {} })
  await h.settle()
  assert.equal(h.calls.length, 2)
  assert.equal(h.calls[1].requestId, h.calls[0].requestId)
  assert.ok(text(h.render()).includes(h.calls[0].requestId))
})

for (const entry of ["tab", "receipt button", "tab after refresh"]) {
  test(`registered speakers can submit a second proposal via ${entry}`, async () => {
    const storage = new Map()
    let h = mount({ loseFirst: false, storage })
    await fill(h)
    nodes(h.render()).find(node => node.type === "form").props.onSubmit({ preventDefault() {} })
    await h.settle()
    const firstId = h.calls[0].requestId
    assert.ok(text(h.render()).includes("Proposal submitted successfully"))
    if (entry === "tab after refresh") {
      h = mount({ loseFirst: false, storage })
      await h.settle()
    }
    const tree = h.render()
    if (entry === "receipt button") {
      nodes(tree).find(node => node.type === "Button" && text(node).includes("Submit another proposal")).props.onClick()
    } else {
      const trigger = nodes(tree).find(node => node.type === "TabsTrigger" && node.props.value === "new")
      assert.equal(trigger.props.disabled, false)
      nodes(tree).find(node => node.type === "Tabs").props.onValueChange("new")
    }
    assert.equal(storage.has("how.cfp.receipt.v1"), false)
    await fill(h)
    nodes(h.render()).find(node => node.props.id === "title").props.onChange({ target: { value: "Second proposal" } })
    nodes(h.render()).find(node => node.type === "form").props.onSubmit({ preventDefault() {} })
    await h.settle()
    const second = h.calls.at(-1)
    assert.notEqual(second.requestId, firstId)
    assert.equal(second.expectedUserId, user.id)
    assert.equal(second.title, "Second proposal")
    assert.ok(text(h.render()).includes(second.requestId))
    if (entry !== "tab after refresh") {
      assert.equal(h.calls.length, 2)
      assert.equal(nodes(h.render()).filter(node => node.type === "Card").length, 2)
    }
  })
}

for (const guest of [false, true]) test(`menu opens a second proposal after ${guest ? "guest" : "account"} submission`, async () => {
  const storage = new Map()
  const h = mount({ guest, loseFirst: false, storage })
  await fill(h, guest)
  nodes(h.render()).find(node => node.type === "form").props.onSubmit({ preventDefault() {} })
  await h.settle()
  const firstId = h.calls[0].requestId
  assert.ok(text(h.render()).includes("Proposal submitted successfully"))
  h.openFromMenu()
  assert.equal(storage.has("how.cfp.receipt.v1"), false)
  assert.ok(!text(h.render()).includes("Proposal submitted successfully"))
  await fill(h, guest)
  nodes(h.render()).find(node => node.props.id === "title").props.onChange({ target: { value: "Second proposal" } })
  nodes(h.render()).find(node => node.type === "form").props.onSubmit({ preventDefault() {} })
  await h.settle()
  assert.equal(h.calls.length, 2)
  assert.notEqual(h.calls[1].requestId, firstId)
  assert.equal(h.calls[1].title, "Second proposal")
})
