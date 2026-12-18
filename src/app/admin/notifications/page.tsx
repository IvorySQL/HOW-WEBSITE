"use client"

import { Suspense, useState } from "react"
import { useSearchParams } from "next/navigation"
import { useLocale } from "@/lib/i18n/provider"
import { Button } from "@/components/ui/button"
import SiteNotifications from "./site-notifications"
import { EmailNotifications } from "./email-notifications"

function NotificationTabs() {
  const params = useSearchParams()
  const zh = useLocale() === "zh"
  const [tab, setTab] = useState(params.get("channel") === "site" ? "site" : "email")
  return <div className="space-y-6">
    <div className="flex gap-2" aria-label={zh ? "通知方式" : "Notification channel"}>
      <Button variant={tab === "email" ? "default" : "outline"} aria-pressed={tab === "email"} onClick={() => setTab("email")}>{zh ? "邮件通知" : "Email notifications"}</Button>
      <Button variant={tab === "site" ? "default" : "outline"} aria-pressed={tab === "site"} onClick={() => setTab("site")}>{zh ? "站内通知" : "In-app notifications"}</Button>
    </div>
    <div hidden={tab !== "email"}><EmailNotifications /></div>
    {tab === "site" && <SiteNotifications />}
  </div>
}
export default function NotificationsPage() {
  return <Suspense><NotificationTabs /></Suspense>
}
