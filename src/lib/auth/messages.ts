import type { AuthErrorCode } from "./login"

export const authErrors: Record<AuthErrorCode, { en: string; zh: string }> = {
  privacy_required: { en: "Read and agree to the Privacy Policy before continuing.", zh: "请先阅读并同意隐私条款，再继续。" },
  invalid_input: { en: "Enter a valid email address.", zh: "请填写有效邮箱。" },
  invalid_credentials: { en: "Could not sign in with this email. Please request a new magic link.", zh: "无法使用此邮箱登录，请获取新的登录链接。" },
  email_exists: { en: "This email address is already registered. Request a magic link to sign in.", zh: "该邮箱已注册，请获取登录链接。" },
  email_not_confirmed: { en: "Confirm your account using the email sent to you before signing in.", zh: "请先通过确认邮件激活账号，再登录。" },
  rate_limited: { en: "Too many attempts. Please wait and try again.", zh: "操作过于频繁，请稍后重试。" },
  auth_failed: { en: "The sign-in link is invalid or expired. Please request a new magic link.", zh: "登录链接无效或已过期，请获取新的登录链接。" },
  google_auth_failed: { en: "Google sign-in was not completed. Try again or sign in with email.", zh: "Google 登录未完成。请重试，或使用邮箱登录。" },
  operation_failed: { en: "Could not complete the request. Please try again.", zh: "暂时无法完成操作，请重试。" },
}
