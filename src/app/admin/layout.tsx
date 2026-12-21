"use client"

import { useLocale } from "@/lib/i18n/provider"

import { isMockMode } from "@/lib/utils"
import { useEffect, useState } from "react"
import { useRouter, usePathname } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { common } from "@/lib/i18n/translations"
import { AdminNavigation } from "@/components/admin/navigation"

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const locale = useLocale()
  const [loading, setLoading] = useState(() => !isMockMode())
  const [access, setAccess] = useState<{ role: "admin" | "reviewer"; pathname: string } | null>(null)
  const pathname = usePathname()
  const router = useRouter()

  useEffect(() => {
    let active = true
    let generation = 0
    let owner: string | null | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const supabase = isMockMode() ? null : createClient()
    async function checkAuth() {
      if (!supabase) return
      const version = ++generation
      try {
        const { data: { user } } = await supabase.auth.getUser()
        if (!active || version !== generation) return
        owner = user?.id ?? null
        if (!user) {
          setAccess(null)
          router.push("/auth/login")
          return
        }
        const { data: profile } = await supabase
          .from("profiles")
          .select("role")
          .eq("id", user.id)
          .single()
        if (!active || version !== generation) return
        if (profile?.role !== "admin" && profile?.role !== "reviewer") {
          setAccess(null)
          router.push("/")
          return
        }
        if (profile.role === "reviewer" && pathname !== "/admin/evaluation") {
          setAccess(null)
          router.replace("/admin/evaluation")
          return
        }
        setAccess({ role: profile.role, pathname })
      } catch {
        if (!active || version !== generation) return
        setAccess(null)
        setLoading(false)
        router.push("/auth/login")
        return
      }
      setLoading(false)
    }
    void checkAuth()
    const subscription = supabase?.auth.onAuthStateChange((_event, session) => {
      generation++
      const next = session?.user.id ?? null
      if (owner !== next) {
        owner = next
        setAccess(null)
        setLoading(true)
      }
      clearTimeout(timer)
      timer = setTimeout(() => { void checkAuth() }, 0)
    })
    return () => { active = false; clearTimeout(timer); subscription?.data.subscription.unsubscribe() }
  }, [router, pathname])

  async function handleLogout() {
    if (isMockMode()) {
      router.push("/")
      return
    }
    try {
      const supabase = createClient()
      await supabase.auth.signOut()
    } catch {}
    router.push("/")
  }

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-muted-foreground">{common.loading[locale]}</div>
  }

  if (!isMockMode() && (!access || access.pathname !== pathname)) return null

  if (pathname === "/admin/preview") return <>{children}</>

  return (
    <div className="flex min-h-[calc(100vh-4rem)] flex-col md:flex-row">
      <AdminNavigation pathname={pathname} locale={locale} onLogout={handleLogout} role={access?.role ?? "admin"} />

      <main className={`min-w-0 flex-1 p-4 sm:p-6 lg:p-8 ${pathname === "/admin/settings" || pathname === "/admin/notifications" ? "" : "overflow-auto"}`}>
        {children}
      </main>
    </div>
  )
}
