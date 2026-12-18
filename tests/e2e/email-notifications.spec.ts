import { expect, test } from "@playwright/test"

// Isolated UI fixture; the email API is always intercepted and no mail is sent.
test("select session speakers, preview substitutions, confirm send, and inspect history", async ({ page }) => {
  const baseURL = process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3019"
  await page.context().addCookies([{ name: "lang", value: "en", url: baseURL }])
  const recipients = [
    { id: "s1:0", sessionId: "s1", title: "Session One", status: "approved", name: "Alex", email: "alex@example.test", role: "primary", profile: "https://conference.example/profile" },
    { id: "s1:1", sessionId: "s1", title: "Session One", status: "approved", name: "Sam", email: "sam@example.test", role: "co", profile: "https://conference.example/profile" },
    { id: "s2:0", sessionId: "s2", title: "Session Two", status: "approved", name: "Alex", email: "alex@example.test", role: "guest", profile: "https://conference.example/profile" },
  ]
  let sends = 0
  let history: unknown[] = []
  await page.route("**/api/admin/email-notifications**", async route => {
    const request = route.request()
    if (request.method() === "GET") {
      await route.fulfill({ json: request.url().includes("view=history") ? { rows: history } : { rows: recipients, configured: true } })
      return
    }
    const data = request.postDataJSON()
    const rows = recipients.filter(row => data.draft.ids.includes(row.id)).map(row => ({ ...row,
      subject: data.draft.subject.replace(/\{title\}/g, row.title),
      text: data.draft.body.replace(/\{(name|email|title|profile)\}/g, (_: string, key: keyof typeof row) => row[key]),
    }))
    if (data.action === "preview") {
      await route.fulfill({ json: { rows, from: "HOW <hello@example.test>", token: "a".repeat(64) } })
    } else {
      sends++
      history = [{ id: data.requestId, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), status: "sent", provider_ids: rows.map((_, i) => `provider-${i}`), payload: { from: "HOW <hello@example.test>", ...data.draft, rows } }]
      await route.fulfill({ json: { count: rows.length, status: "sent" } })
    }
  })
  await page.goto("/admin/notifications")
  await expect(page.getByRole("heading", { name: "Email notifications" })).toBeVisible()
  await page.getByLabel("Session status", { exact: true }).selectOption("approved")
  await expect(page.getByText("Guest primary speaker", { exact: true })).toBeVisible()
  await expect(page.getByText("Co-speaker", { exact: true })).toBeVisible()
  await page.getByLabel("Select all matches").check()
  await expect(page.getByRole("button", { name: "Send emails", exact: true })).toBeDisabled()
  await page.getByRole("button", { name: "Preview personalized emails" }).click()
  const preview = page.getByRole("dialog")
  await expect(preview).toContainText("alex@example.test")
  await expect(preview.locator("article")).toContainText("Session One")
  await expect(preview.locator("article")).not.toContainText("{name}")
  await page.getByLabel("Recipient / session", { exact: true }).selectOption("2")
  await expect(preview.locator("article")).toContainText("Session Two")
  await page.getByRole("button", { name: "Done reviewing" }).click()
  await page.getByRole("button", { name: "Send emails", exact: true }).click()
  await expect(page.getByRole("dialog")).toContainText("3 personalized emails to 2 email addresses")
  expect(sends).toBe(0)
  await page.getByRole("button", { name: "Cancel", exact: true }).click()
  expect(sends).toBe(0)
  await page.getByRole("button", { name: "Send emails", exact: true }).click()
  await page.getByRole("button", { name: "Confirm send", exact: true }).click()
  await expect(page.getByRole("button", { name: "View messages" })).toBeVisible()
  expect(sends).toBe(1)
  await page.getByRole("button", { name: "View messages" }).click()
  await expect(page.getByRole("dialog").locator("details")).toHaveCount(3)
})
