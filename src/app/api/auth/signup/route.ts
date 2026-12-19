export async function POST() {
  return Response.json({ code: "password_signup_disabled", msg: "Use a magic link or Google to sign in." }, {
    status: 410, headers: { "Cache-Control": "no-store" },
  })
}
