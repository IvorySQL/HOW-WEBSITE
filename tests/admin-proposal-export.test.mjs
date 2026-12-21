import assert from "node:assert/strict"
import { test } from "node:test"
import { parse } from "csv-parse/sync"
import { createClient } from "@supabase/supabase-js"
import { loadAdminProposals, proposalsToCSV } from "../src/lib/admin/proposals.ts"

const guest = {
  id: "p1", user_id: null, title: '="Demo, CFP"', title_zh: null,
  abstract: "第一行\n第二行", abstract_zh: null, duration: 5, type: "lightning",
  status: "pending", admin_feedback: null, created_at: "2026-12-01T16:00:00Z",
  guest_email: "guest@example.test",
  proposal_details: { language: "zh", full_name: "测试讲者", company: "团队", position: "开发",
    bio: '+unsafe', outline: '一，二，三', photo_url: null },
}
const member = {
  ...guest, id: "p2", user_id: "signed-in", title: "Member proposal", type: "talk", duration: 30,
  status: "waitlisted", admin_feedback: "Review feedback", guest_email: null, proposal_details: null,
  profiles: { full_name: "Member", company: "Community" },
}

test("the full CSV includes complete pending and reviewed proposals even when an email is absent", () => {
  const csv = proposalsToCSV([guest, member], "zh")
  assert.equal(csv[0], "\uFEFF")
  const rows = parse(csv, { columns: true, bom: true })
  assert.equal(rows.length, 2)
  assert.equal(rows[0]["标题"], `'${guest.title}`)
  assert.equal(rows[0]["议题简介"], guest.abstract)
  assert.equal(rows[0]["议题大纲"], guest.proposal_details.outline)
  assert.equal(rows[0]["讲者简介"], "'+unsafe")
  assert.equal(rows[0]["访客联系邮箱"], "guest@example.test")
  assert.equal(rows[0]["审核状态"], "待审核")
  assert.equal(rows[1]["讲者姓名"], "Member")
  assert.equal(rows[1]["访客联系邮箱"], "")
  assert.equal(rows[1]["审核备注"], "Review feedback")
})

test("CSV exports localized average scores and leaves unrated proposals blank", () => {
  for (const [locale, header] of [["en", "Average review score (out of 5)"], ["zh", "平均评分（满分 5 分）"]]) {
    const proposals = [
      { ...member, evaluation_score: { average: 4.25, ratings: 4, evaluations: 5 } },
      { ...guest, evaluation_score: { average: null, ratings: 0, evaluations: 1 } },
      guest,
    ]
    const rows = parse(proposalsToCSV(proposals, locale), { columns: true, bom: true })
    assert.deepEqual(rows.map(row => row[header]), ["4.3", "", ""])
  }
})

test("admin proposal reads follow a stable cursor past the row limit", async () => {
  const first = Array.from({ length: 1000 }, (_, i) => ({
    ...guest, id: String(i).padStart(4, "0"), created_at: "2026-12-01T16:00:00.123456+00:00",
  }))
  const last = { ...first[0], id: "1000" }
  let calls = 0
  const client = createClient("https://db.example.test", "test-key", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: async input => {
      if (new URL(input).pathname.endsWith("/rpc/proposal_evaluation_scores")) return Response.json([])
      const { searchParams } = new URL(input)
      assert.equal(searchParams.get("withdrawn_at"), "is.null")
      assert.equal(searchParams.get("limit"), "1000")
      assert.equal(searchParams.get("order"), "created_at.desc,id.asc")
      if (calls === 1) assert.ok(searchParams.get("or")?.includes("id.gt.0999"))
      if (calls === 2) assert.ok(searchParams.get("or")?.includes("id.gt.1000"))
      return Response.json([first, [last], []][calls++])
    } },
  })
  const rows = await loadAdminProposals(client)
  assert.equal(rows.length, 1001)
  assert.equal(rows.at(-1).id, "1000")
})

test("admin proposals attach account emails by owner and keep guest contacts separate", async () => {
  let reads = 0
  let lookups = 0
  const client = createClient("https://db.example.test", "test-key", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: async (input, options) => {
      if (new URL(input).pathname.endsWith("/rpc/proposal_evaluation_scores")) return Response.json([])
      if (new URL(input).pathname.endsWith("/rpc/admin_proposal_account_emails")) {
        lookups++
        assert.deepEqual(JSON.parse(options.body), { p_user_ids: [member.user_id] })
        return Response.json([{ user_id: member.user_id, email: "member@example.test" }])
      }
      return Response.json(reads++ === 0 ? [guest, member, { ...member, id: "p3" }] : [])
    } },
  })
  const rows = await loadAdminProposals(client)
  assert.equal(lookups, 1)
  assert.equal(rows[0].account_email, null)
  assert.equal(rows[0].guest_email, guest.guest_email)
  assert.equal(rows[1].account_email, "member@example.test")
  assert.equal(rows[2].account_email, "member@example.test")
})

test("failed account email lookup is reported instead of silently showing missing contacts", async () => {
  const client = createClient("https://db.example.test", "test-key", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: async input => new URL(input).pathname.includes("/rpc/")
      ? Response.json({ message: "administrator access required" }, { status: 403 })
      : Response.json([member]) },
  })
  await assert.rejects(loadAdminProposals(client), /proposal_email_load_failed/)
})

test("session publication uses the CFP primary speaker rather than a legacy assignment or co-speaker", async () => {
  let reads = 0
  const primary = { id: "actual-primary", name: "Submitter", publication_status: "draft" }
  const client = createClient("https://db.example.test", "test-key", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: async input => {
      if (new URL(input).pathname.endsWith("/rpc/proposal_evaluation_scores")) return Response.json([])
      assert.ok(new URL(input).searchParams.get("select").includes("cfp_session_speakers"))
      return Response.json(reads++ === 0 ? [{ ...guest, speaker_id: "legacy-selection", cfp_session_speakers: [
        { position: 1, speaker: { id: "co", name: "Co-speaker", publication_status: "published" } },
        { position: 0, speaker: primary },
      ] }] : [])
    } },
  })
  const [proposal] = await loadAdminProposals(client)
  assert.deepEqual(proposal.primary_speaker, primary)
  assert.equal(proposal.primary_speaker.publication_status, "draft")
  assert.equal(proposal.cfp_session_speakers, undefined)
})

test("Sessions cards receive the same persisted evaluation average and rating count", async () => {
  const id = "11111111-1111-4111-8111-111111111111"
  let reads = 0
  const client = createClient("https://db.example.test", "test-key", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: async (input, options) => {
      if (new URL(input).pathname.endsWith("/rpc/proposal_evaluation_scores")) {
        assert.deepEqual(JSON.parse(options.body), { p_session_ids: [id] })
        return Response.json([{ session_id: id, average: 4.5, ratings: 2, evaluations: 3 }])
      }
      return Response.json(reads++ === 0 ? [{ ...guest, id }] : [])
    } },
  })
  const [proposal] = await loadAdminProposals(client)
  assert.equal(proposal.evaluation_score.average, 4.5)
  assert.equal(proposal.evaluation_score.ratings, 2)
  assert.equal(proposal.evaluation_score.evaluations, 3)
})
