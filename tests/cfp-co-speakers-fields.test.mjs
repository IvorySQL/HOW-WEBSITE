import assert from "node:assert/strict"
import { test } from "node:test"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import ts from "typescript"
import { nodes, text } from "./helpers/mount-account-screen.mjs"
const js = ts.transpileModule(readFileSync(new URL("../src/components/cfp/co-speakers-fields.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
function mount(prepare = async () => "jpeg") {
 const slots = [], cleanups = [], busy = []
 let index = 0, value = [], tree
 const modules = {
  react: {
   useState(initial) { const at = index++; if (!(at in slots)) slots[at] = initial; return [slots[at], next => { slots[at] = next }] },
   useRef(initial) { const at = index++; return slots[at] ??= { current: initial } },
   useEffect(fn) { const at = index++; if (!(at in slots)) { slots[at] = true; cleanups.push(fn()) } },
  },
  "react/jsx-runtime": { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
  "@/lib/cfp/co-speakers": { prepareCoSpeakerPhoto: prepare },
  "next/image": { default: "Image" },
 }
 const context = { exports: {}, require: name => modules[name] ?? new Proxy({}, { get: (_t, key) => key }) }
 vm.runInNewContext(js, context)
 function render() { index = 0; tree = context.exports.CoSpeakersFields({ value, onChange: next => { value = next }, locale: "en", onBusyChange: next => busy.push(next) }); return tree }
 render()
 return { render, busy, nodes: () => nodes(tree), value: () => value, button: label => nodes(tree).find(node => node.type === "Button" && text(node) === label), unmount: () => cleanups.forEach(fn => fn?.()), async flush() { await new Promise(resolve => setImmediate(resolve)); render() } }
}
test("co-speaker form starts empty, caps additions at two, and allows removal", () => {
 const h = mount()
 assert.equal(h.value().length, 0)
 h.button("Add co-speaker").props.onClick(); h.render()
 h.button("Add co-speaker").props.onClick(); h.render()
 assert.equal(h.value().length, 2)
 assert.equal(h.button("Add co-speaker"), undefined)
 assert.equal(h.nodes().filter(node => node.type === "Input" && node.props.type === "email" && node.props.required).length, 2)
 h.button("Remove").props.onClick(); h.render()
 assert.equal(h.value().length, 1)
 assert.ok(h.button("Add co-speaker"))
})
test("photo processing blocks changes and submission until the preview is ready", async () => {
 let resolve
 const h = mount(() => new Promise(done => { resolve = done }))
 h.button("Add co-speaker").props.onClick(); h.render()
 h.nodes().find(node => node.type === "Input" && node.props.type === "file").props.onChange({ target: { files: [{}], value: "file" } }); h.render()
 assert.equal(h.nodes()[0].props.disabled, true)
 assert.deepEqual(h.busy, [true])
 resolve("jpeg"); await h.flush()
 assert.equal(h.value()[0].photo, "jpeg")
 assert.equal(h.nodes().find(node => node.type === "Image").props.src, "data:image/jpeg;base64,jpeg")
 assert.deepEqual(h.busy, [true, false])
 h.button("Remove photo").props.onClick(); h.render()
 assert.equal(h.value()[0].photo, null)
})
test("photo failure preserves details and a late upload cannot cross account changes", async () => {
 const h = mount(async () => { throw Error("invalid photo") })
 h.button("Add co-speaker").props.onClick(); h.render()
 const file = () => h.nodes().find(node => node.type === "Input" && node.props.type === "file")
 file().props.onChange({ target: { files: [{}], value: "file" } }); await h.flush()
 assert.ok(h.nodes().find(node => node.props?.role === "alert"))
 assert.equal(h.value().length, 1)
 let resolve
 const stale = mount(() => new Promise(done => { resolve = done }))
 stale.button("Add co-speaker").props.onClick(); stale.render()
 stale.nodes().find(node => node.type === "Input" && node.props.type === "file").props.onChange({ target: { files: [{}], value: "file" } })
 stale.unmount(); resolve("stale"); await stale.flush()
 assert.equal(stale.value()[0].photo, null)
})
