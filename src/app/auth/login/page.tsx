"use client"

import { useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { useLocale } from "@/lib/i18n/provider"
import { LoginError, signInAccount } from "@/lib/auth/login"
import type { AuthErrorCode } from "@/lib/auth/login"
import { authErrors } from "@/lib/auth/messages"
import { safeAuthRedirect } from "@/lib/auth/redirect"
import { PrivacyConfirmation } from "@/components/privacy-confirmation"
import { GoogleSignIn } from "@/components/google-sign-in"

export default function LoginPage() {
  const locale = useLocale()
  const [email, setEmail] = useState("")
  const [privacyAccepted, setPrivacyAccepted] = useState(false)
  const [sentEmail, setSentEmail] = useState("")
  const [loading, setLoading] = useState(false)
  const [loginError, setLoginError] = useState<AuthErrorCode | null>(null)
  const pending = useRef(false)
  const searchParams = useSearchParams()
  const redirect = safeAuthRedirect(searchParams.get("redirect"))
  const callbackError = searchParams.get("error")
  const errorCode = loginError || (callbackError === "auth_failed" || callbackError === "google_auth_failed" ? callbackError : null)

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault()
    if (pending.current) return
    if (!privacyAccepted) { setLoginError("privacy_required"); return }
    pending.current = true
    setLoading(true)
    setLoginError(null)
    try {
      const callback = new URL("/auth/callback", window.location.origin)
      callback.searchParams.set("next", redirect)
      await signInAccount(createClient(), { email, privacyAccepted }, callback.href)
      setSentEmail(email.trim())
    } catch (error) { setLoginError(error instanceof LoginError ? error.code : "operation_failed") }
    finally { pending.current = false; setLoading(false) }
  }

  return (
    <div className="min-h-[80vh] flex items-center justify-center px-4">
      <Card className="w-full max-w-md bg-zinc-900 border-zinc-800">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl"><h1>{locale === "zh" ? "登录" : "Sign In"}</h1></CardTitle>
          <CardDescription>{locale === "zh" ? "使用邮箱链接或 Google 登录，新用户将自动创建账号。" : "Sign in with an email link or Google. New accounts are created automatically."}</CardDescription>
        </CardHeader>
        <CardContent>
          {sentEmail ? (
            <div role="status" className="space-y-3 text-sm">
              <p>{locale === "zh" ? `登录链接已发送至 ${sentEmail}，请查看收件箱。` : `Check your inbox — we sent a magic link to ${sentEmail}.`}</p>
              <p>{locale === "zh" ? "请在此浏览器中打开邮件里的链接以完成登录。" : "Open the link in this browser to finish signing in."}</p>
              <Button variant="outline" onClick={() => { setSentEmail(""); setLoginError(null) }}>{locale === "zh" ? "重新发送或更换邮箱" : "Send another link or use a different email"}</Button>
            </div>
          ) : <form onSubmit={handleLogin} className="space-y-4" aria-busy={loading}>
            <div className="space-y-2">
              <Label htmlFor="email">{locale === "zh" ? "邮箱" : "Email"}</Label>
              <Input
                id="email"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={loading}
                maxLength={254}
                autoComplete="email"
              />
            </div>
            <PrivacyConfirmation id="magic-link-privacy" locale={locale} checked={privacyAccepted} disabled={loading} onChange={value => { setPrivacyAccepted(value); if (loginError === "privacy_required") setLoginError(null) }} />
            {errorCode && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{authErrors[errorCode][locale]}</p>}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? (locale === "zh" ? "发送中..." : "Sending...") : (locale === "zh" ? "发送登录链接" : "Send magic link")}
            </Button>
          </form>}
          <GoogleSignIn locale={locale} redirect={redirect} disabled={loading} />
        </CardContent>
      </Card>
    </div>
  )
}
