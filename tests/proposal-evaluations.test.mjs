import assert from "node:assert/strict"
import { test } from "node:test"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import ts from "typescript"
import * as evaluations from "../src/lib/admin/evaluations.ts"
const id = "11111111-1111-4111-8111-111111111111"
const reviewer = "22222222-2222-4222-8222-222222222222"

test("evaluations allow comment-only, rating-only and both; reviewer identity is never submitted", async () => {
  for (const [rating, comment] of [[null, "Useful"], [1, ""], [5, " Excellent "]]) {
    const calls = []
    await evaluations.saveEvaluation({ rpc: async (name, args) => { calls.push({ name, args }); return { error: null } } }, { sessionId: id, rating, comment })
    assert.deepEqual(calls, [{ name: "save_proposal_evaluation", args: { p_session_id: id, p_rating: rating, p_comment: comment.trim() } }])
  }
})
test("empty evaluations, invalid scores, overlong comments and forged authors never reach the database", async () => {
  const db = { rpc: () => assert.fail("Invalid write") }
  for (const input of [
    { rating: null, comment: " " }, { rating: 0, comment: "a" }, { rating: 6, comment: "" },
    { rating: 1.5, comment: "" }, { rating: 3, comment: "a".repeat(5001) },
    { rating: 3, comment: "", reviewerId: reviewer },
  ]) await assert.rejects(evaluations.saveEvaluation(db, { sessionId: id, ...input }), { code: "invalid" })
})
test("closed proposals and revoked permissions are reported without exposing database errors", async () => {
  for (const [message, code] of [["EVALUATION_NOT_PENDING", "not_pending"], ["EVALUATION_FORBIDDEN", "forbidden"], ["secret database detail", "failed"]]) {
    await assert.rejects(evaluations.saveEvaluation({ rpc: async () => ({ error: { message } }) }, { sessionId: id, rating: 4, comment: "" }), error => error.code === code && !error.message.includes("secret"))
  }
})
test("score reads preserve unrated proposals and fractional averages", async () => {
  const db = { rpc: async () => ({ data: [{ session_id: id, average: 3.5, ratings: 2, evaluations: 3 }, { session_id: reviewer, average: null, ratings: 0, evaluations: 1 }], error: null }) }
  const result = await evaluations.loadEvaluationScores(db, [id, reviewer])
  assert.equal(result.get(id).average, 3.5)
  assert.equal(result.get(reviewer).average, null)
})
test("evaluation actions require a trusted admin or reviewer profile before reaching RPCs", async () => {
  const js = ts.transpileModule(readFileSync(new URL("../src/app/admin/evaluation/actions.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  for (const role of ["user", "reviewer", "admin", null]) {
    let calls = 0
    const db = {
      auth: { getUser: async () => ({ data: { user: { id: reviewer, user_metadata: { role: "admin" } } } }) },
      from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: role ? { role } : null }) }) }) }),
      rpc: async () => { calls++; return { data: { proposals: [], currentUserId: reviewer, total: 0, page: 1, pageSize: 20 }, error: null } },
    }
    const context = { exports: {}, require: name => ({ "@/lib/supabase/server": { createServerSupabase: async () => db }, "@/lib/admin/evaluations": evaluations })[name] }
    vm.runInNewContext(js, context)
    const result = await context.exports.listEvaluations(1)
    const allowed = role === "reviewer" || role === "admin"
    assert.equal(result.ok, allowed)
    assert.equal(calls, allowed ? 1 : 0)
    if (allowed) {
      const wrongAccount = await context.exports.submitEvaluation({ sessionId: id, rating: 3, comment: "" }, id)
      assert.equal(wrongAccount.code, "forbidden")
      assert.equal(calls, 1, "Changed accounts must not save as another reviewer")
    }
  }
})

test("route protection admits reviewers only to Evaluation, including direct URLs", async () => {
  const js = ts.transpileModule(readFileSync(new URL("../src/proxy.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  for (const role of ["admin", "reviewer", "user", null]) for (const pathname of ["/admin/evaluation", "/admin/accounts", "/admin/sessions", "/admin/evaluation-other"]) {
    const context = { exports: {}, URL, process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://db.example.test", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test" } }, require: name => ({
      "next/server": { NextResponse: { next: () => ({ allowed: true }), redirect: url => ({ redirect: url.pathname }) } },
      "@supabase/ssr": { createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: role ? { id: reviewer } : null } }) }, from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { role } }) }) }) }) }) },
    })[name] }
    vm.runInNewContext(js, context)
    const result = await context.exports.proxy({ method: "GET", nextUrl: { pathname }, url: `https://example.test${pathname}`, cookies: { getAll: () => [] } })
    assert.equal(result.allowed === true, role === "admin" || (role === "reviewer" && pathname === "/admin/evaluation"))
    if (role === "reviewer" && pathname !== "/admin/evaluation") assert.equal(result.redirect, "/admin/evaluation")
  }
})

test("evaluation filters are validated and sent together with server pagination", async () => {
  const calls = []
  const db = { rpc: async (name, args) => {
    calls.push({ name, args })
    return { data: { proposals: [], currentUserId: reviewer, total: 0, page: 1, pageSize: 20 }, error: null }
  } }
  await evaluations.loadEvaluations(db, 2, { reviewStatus: "unreviewed", type: "workshop", duration: 45 })
  assert.deepEqual(calls[0], { name: "list_proposal_evaluations", args: { p_page: 2, p_review_status: "unreviewed", p_type: "workshop", p_duration: 45 } })
  await evaluations.loadEvaluations(db, 1)
  assert.deepEqual(calls[1].args, { p_page: 1, p_review_status: "all", p_type: "all", p_duration: null })
  for (const filters of [{ reviewStatus: "approved" }, { type: "invalid" }, { duration: 0 }, { duration: 45.5 }, { duration: "30" }, { unexpected: true }]) {
    await assert.rejects(evaluations.loadEvaluations(db, 1, filters), { code: "invalid" })
  }
  assert.equal(calls.length, 2)
})
