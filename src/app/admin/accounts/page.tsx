"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { Bell, Search, RefreshCw, ChevronLeft, ChevronRight, ShieldCheck, Ban } from "lucide-react"
import { toast } from "sonner"
import { useLocale } from "@/lib/i18n/provider"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { listAccounts, updateAccountRole, disableAccount } from "@/app/admin/actions/accounts"
import type { AccountRole, AccountErrorCode, AccountFilters, AccountWorkspace, ManagedAccount } from "@/lib/admin/accounts"

const errors: Record<AccountErrorCode, { zh: string; en: string }> = {
  invalid: { zh: "输入无效，请检查后重试。", en: "Check your input and try again." },
  forbidden: { zh: "当前账号没有管理权限，请重新登录。", en: "Administrator access is required. Please sign in again." },
  conflict: { zh: "这个账号的角色已被修改，请取消后刷新列表。", en: "This account's role has changed. Cancel and refresh the list." },
  last_admin: { zh: "不能撤销最后一名管理员。", en: "The last administrator cannot be removed." },
  self_revoke: { zh: "不能撤销自己的管理员权限。", en: "You cannot revoke your own administrator access." },
  self_disable: { zh: "不能停用自己的账号。", en: "You cannot disable your own account." },
  disabled: { zh: "该账号已停用，不能更改角色。", en: "This account is disabled and its role cannot be changed." },
  not_configured: { zh: "服务器尚未配置账号停用功能，请联系网站维护人员。", en: "Account disabling is not configured. Contact the site operator." },
  ban_pending: { zh: "账号的数据访问已被阻止，但尚未确认登录已被禁止。请重试以完成停用。", en: "Account data access is blocked, but the sign-in block is not yet confirmed. Retry to finish disabling the account." },
  not_found: { zh: "账号已不存在，请取消后刷新列表。", en: "This account no longer exists. Cancel and refresh the list." },
  failed: { zh: "操作失败，请重试。", en: "The request failed. Please try again." },
}

export default function AccountsPage() {
  const locale = useLocale()
  const zh = locale === "zh"
  const [query, setQuery] = useState("")
  const [role, setRole] = useState<"all" | AccountRole>("all")
  const [filters, setFilters] = useState<AccountFilters>({ query: "", role: "all", page: 1 })
  const [revision, setRevision] = useState(0)
  const [workspace, setWorkspace] = useState<AccountWorkspace | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<AccountErrorCode | null>(null)
  const [target, setTarget] = useState<ManagedAccount | null>(null)
  const [nextRole, setNextRole] = useState<AccountRole>("user")
  const [disableTarget, setDisableTarget] = useState<ManagedAccount | null>(null)
  const [disableReason, setDisableReason] = useState("")
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<AccountErrorCode | null>(null)
  const savingRef = useRef(false)

  useEffect(() => {
    let active = true
    void listAccounts(filters).then(result => {
      if (!active) return
      if (result.ok) setWorkspace(result.data)
      else { setWorkspace(null); setLoadError(result.code) }
    }).catch(() => { if (active) { setWorkspace(null); setLoadError("failed") } })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [filters, revision])

  function refresh(next?: AccountFilters) {
    setLoading(true)
    setLoadError(null)
    setWorkspace(null)
    if (next) setFilters(next)
    else setRevision(value => value + 1)
  }

  async function confirmRole() {
    if (!target || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setSaveError(null)
    try {
      const result = await updateAccountRole({ id: target.id, expectedRole: target.role, role: nextRole })
      if (!result.ok) {
        setSaveError(result.code)
        if (result.code === "forbidden") { setWorkspace(null); setLoadError("forbidden") }
        return
      }
      toast.success(zh ? "账号权限已更新" : "Account access updated")
      setTarget(null)
      refresh()
    } catch { setSaveError("failed") }
    finally { savingRef.current = false; setSaving(false) }
  }

  async function confirmDisable() {
    if (!disableTarget || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setSaveError(null)
    try {
      const result = await disableAccount({ id: disableTarget.id, expectedRole: disableTarget.role, reason: disableReason })
      if (!result.ok) {
        setSaveError(result.code)
        if (result.code === "ban_pending") refresh()
        if (result.code === "forbidden") { setWorkspace(null); setLoadError("forbidden") }
        return
      }
      toast.success(zh ? "账号已停用" : "Account disabled")
      setDisableTarget(null)
      refresh()
    } catch { setSaveError("failed") }
    finally { savingRef.current = false; setSaving(false) }
  }

  function openDisable(account: ManagedAccount) {
    setSaveError(null)
    setDisableTarget(account)
    setDisableReason(workspace?.disabledHistory.find(item => item.account_id === account.id)?.reason ?? "")
  }

  const roleLabel = (value: string) => value === "admin" ? (zh ? "管理员" : "Administrator") : value === "reviewer" ? (zh ? "评审员" : "Reviewer") : (zh ? "普通用户" : "User")
  const date = (value: string) => new Date(value).toLocaleDateString(zh ? "zh-CN" : "en-GB")

  return <div className="mx-auto max-w-6xl space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold">{zh ? "账号管理" : "Accounts"}</h1>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" render={<Link href="/admin/notifications?audience=manual" />} nativeButton={false}><Bell className="size-4" />{zh ? "通知指定账号" : "Notify selected accounts"}</Button>
        <Button variant="outline" size="sm" disabled={loading || saving} onClick={() => refresh()}><RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />{zh ? "刷新" : "Refresh"}</Button>
      </div>
    </div>

    <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); refresh({ query, role, page: 1 }) }}>
      <div className="min-w-0 flex-1 basis-60 space-y-2">
        <Label htmlFor="account-search">{zh ? "邮箱或姓名" : "Email or name"}</Label>
        <Input id="account-search" type="search" maxLength={200} value={query} onChange={event => setQuery(event.target.value)} disabled={saving} autoComplete="off" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="account-role">{zh ? "角色" : "Role"}</Label>
        <select id="account-role" value={role} disabled={saving} onChange={event => setRole(event.target.value as typeof role)} className="h-9 max-w-full rounded-md border border-input bg-background px-3 text-sm">
          <option value="all">{zh ? "全部角色" : "All roles"}</option>
          <option value="admin">{roleLabel("admin")}</option>
          <option value="user">{roleLabel("user")}</option>
          <option value="reviewer">{roleLabel("reviewer")}</option>
        </select>
      </div>
      <Button type="submit" className="h-9" disabled={loading || saving}><Search className="size-4" />{zh ? "搜索" : "Search"}</Button>
    </form>

    {loading && <p role="status" className="border-y py-10 text-center text-sm text-muted-foreground">{zh ? "正在加载账号..." : "Loading accounts..."}</p>}
    {loadError && <div role="alert" className="flex flex-wrap items-center gap-3 border-y py-6">
      <p className="text-sm text-red-700 dark:text-red-300">{errors[loadError][locale]}</p>
      <Button variant="outline" size="sm" disabled={loading} onClick={() => refresh()}>{zh ? "重试" : "Retry"}</Button>
    </div>}
    {workspace && <>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground" aria-live="polite">
        <span>{zh ? `找到 ${workspace.total} 个账号` : `${workspace.total} accounts found`}</span>
        <span className="flex items-center gap-1.5"><ShieldCheck className="size-4" />{zh ? `有效管理员共 ${workspace.adminCount} 人` : `${workspace.adminCount} active administrators`}</span>
      </div>
      {workspace.accounts.length === 0 ? <p className="border-y py-10 text-center text-sm text-muted-foreground">{zh ? "没有找到匹配的账号" : "No matching accounts"}</p> :
        <ul className="divide-y border-y" aria-label={zh ? "账号列表" : "Account list"}>
          {workspace.accounts.map(account => <li key={account.id} data-account-id={account.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 py-4 md:grid-cols-[minmax(0,1fr)_8rem_7rem_auto]">
            <div className="min-w-0 space-y-1"><p className="break-words font-medium">{account.fullName || (zh ? "未填写姓名" : "Unnamed account")}</p><p className="break-all text-sm text-muted-foreground">{account.email || (zh ? "无邮箱" : "No email")}</p></div>
            <div className="flex flex-col items-end gap-1 md:items-start">
              <Badge variant={account.role === "admin" ? "default" : "secondary"}>{roleLabel(account.role)}</Badge>
              {account.disabledAt && <Badge variant="destructive">{account.authBanConfirmedAt ? (zh ? "已停用" : "Disabled") : (zh ? "访问已阻止 · 待完成" : "Access blocked · Pending")}</Badge>}
            </div>
            <time dateTime={account.createdAt} className="hidden text-sm text-muted-foreground md:block">{date(account.createdAt)}</time>
            <div className="col-span-2 flex flex-wrap gap-2 md:col-span-1 md:justify-self-end">
              {account.id === workspace.currentUserId ? <span className="text-sm text-muted-foreground">{zh ? "当前账号" : "Current account"}</span> :
                <><Button variant="outline" size="sm" className="h-9" disabled={saving || !!account.disabledAt} onClick={() => { setSaveError(null); setTarget(account); setNextRole(account.role) }}>
                  <ShieldCheck className="size-4" />{zh ? "更改角色" : "Change role"}
                </Button>
                {(!account.disabledAt || !account.authBanConfirmedAt) && <Button variant="outline" size="sm" className="h-9 text-red-700 dark:text-red-300" disabled={saving} onClick={() => openDisable(account)}>
                  <Ban className="size-4" />{account.disabledAt ? (zh ? "重试停用" : "Retry disable") : (zh ? "停用账号" : "Disable account")}
                </Button>}</>}
            </div>
          </li>)}
        </ul>}
      <div className="flex items-center justify-end gap-3">
        <Button variant="outline" size="icon" title={zh ? "上一页" : "Previous page"} aria-label={zh ? "上一页" : "Previous page"} disabled={workspace.page <= 1 || saving} onClick={() => refresh({ ...filters, page: workspace.page - 1 })}><ChevronLeft className="size-4" /></Button>
        <span className="text-sm tabular-nums">{workspace.page} / {Math.max(1, Math.ceil(workspace.total / workspace.pageSize))}</span>
        <Button variant="outline" size="icon" title={zh ? "下一页" : "Next page"} aria-label={zh ? "下一页" : "Next page"} disabled={workspace.page * workspace.pageSize >= workspace.total || saving} onClick={() => refresh({ ...filters, page: workspace.page + 1 })}><ChevronRight className="size-4" /></Button>
      </div>

      <section className="space-y-3 pt-4">
        <h2 className="text-lg font-semibold">{zh ? "最近权限变更" : "Recent access changes"}</h2>
        {workspace.history.length === 0 ? <p className="text-sm text-muted-foreground">{zh ? "暂无变更记录" : "No changes yet"}</p> :
          <ol className="divide-y border-y">
            {workspace.history.map(item => <li key={item.id} className="flex flex-wrap justify-between gap-x-6 gap-y-2 py-3 text-sm">
              <div className="min-w-0 flex-1 basis-60 break-words"><span className="font-medium">{item.targetName || item.targetEmail || (zh ? "未命名账号" : "Unnamed account")}</span>
                {item.targetEmail && <span className="ml-2 break-all text-muted-foreground">{item.targetEmail}</span>}
                <p className="mt-1 text-muted-foreground">{roleLabel(item.oldRole)} → {roleLabel(item.newRole)} · {item.actorName || (zh ? "管理员" : "Administrator")}</p>
              </div>
              <time dateTime={item.createdAt} className="text-muted-foreground">{new Date(item.createdAt).toLocaleString(zh ? "zh-CN" : "en-GB")}</time>
            </li>)}
          </ol>}
      </section>

      <section className="space-y-3 pt-4">
        <h2 className="text-lg font-semibold">{zh ? "最近停用记录" : "Recent account disables"}</h2>
        {workspace.disabledHistory.length === 0 ? <p className="text-sm text-muted-foreground">{zh ? "暂无停用记录" : "No accounts disabled yet"}</p> : <ol className="divide-y border-y">
          {workspace.disabledHistory.map(item => <li key={item.account_id} className="space-y-1 py-3 text-sm">
            <p className="break-words font-medium">{item.target_name || item.target_email}</p>
            <p className="break-all text-muted-foreground">{item.target_email}</p>
            <p className="whitespace-pre-wrap break-words">{item.reason}</p>
            <p className="text-muted-foreground">{item.actor_name} · <time dateTime={item.disabled_at}>{new Date(item.disabled_at).toLocaleString(zh ? "zh-CN" : "en-GB")}</time>
              {!item.auth_ban_confirmed_at && <span> · {zh ? "登录禁止待确认" : "Sign-in block pending"}</span>}
            </p>
          </li>)}
        </ol>}
      </section>
    </>}

    <Dialog open={target !== null} onOpenChange={open => { if (!open && !savingRef.current) { setTarget(null); setSaveError(null) } }}>
      <DialogContent className="rounded-lg" showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle>{zh ? "更改账号角色" : "Change account role"}</DialogTitle>
          <DialogDescription>{zh ? "每个账号只能拥有一个角色。管理员可管理网站及账号；评审员只能访问提案评审。" : "Each account has one role. Administrators manage the site and accounts; reviewers can access proposal evaluation only."}</DialogDescription>
        </DialogHeader>
        {target && <div className="min-w-0 space-y-1"><p className="break-words font-medium">{target.fullName}</p><p className="break-all text-sm text-muted-foreground">{target.email}</p></div>}
        <Label htmlFor="next-account-role">{zh ? "角色" : "Role"}</Label>
        <select id="next-account-role" className="h-10 rounded-md border bg-background px-3" value={nextRole} disabled={saving} onChange={event => setNextRole(event.target.value as AccountRole)}>
          {(["user", "reviewer", "admin"] as const).map(value => <option key={value} value={value}>{roleLabel(value)}</option>)}
        </select>
        {saveError && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{errors[saveError][locale]}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => setTarget(null)}>{zh ? "取消" : "Cancel"}</Button>
          <Button disabled={saving || nextRole === target?.role || saveError === "conflict" || saveError === "not_found" || saveError === "forbidden"} onClick={() => void confirmRole()}>
            {saving && <RefreshCw className="size-4 animate-spin" />}
            {saving ? (zh ? "提交中..." : "Updating...") : (zh ? "保存角色" : "Save role")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={disableTarget !== null} onOpenChange={open => { if (!open && !savingRef.current) { setDisableTarget(null); setSaveError(null) } }}>
      <DialogContent className="rounded-lg" showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle>{zh ? "停用账号" : "Disable account"}</DialogTitle>
          <DialogDescription>{zh ? "停用后，该账号将无法登录或继续访问账号数据。已有记录会保留。请确认账号并填写原因。" : "This blocks sign-in and further access to account data, including from existing sessions. Records are preserved. Confirm the account and enter a reason."}</DialogDescription>
        </DialogHeader>
        {disableTarget && <div className="min-w-0 space-y-1"><p className="break-words font-medium">{disableTarget.fullName}</p><p className="break-all text-sm text-muted-foreground">{disableTarget.email}</p></div>}
        <Label htmlFor="disable-account-reason">{zh ? "停用原因" : "Reason for disabling"}</Label>
        <Textarea id="disable-account-reason" value={disableReason} onChange={event => setDisableReason(event.target.value)} maxLength={500} disabled={saving} />
        {saveError && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{errors[saveError][locale]}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => setDisableTarget(null)}>{zh ? "取消" : "Cancel"}</Button>
          <Button variant="destructive" disabled={saving || disableReason.trim().length < 3 || ["forbidden", "conflict", "last_admin", "self_disable", "not_found"].includes(saveError ?? "")} onClick={() => void confirmDisable()}>
            {saving && <RefreshCw className="size-4 animate-spin" />}
            {saving ? (zh ? "正在停用..." : "Disabling...") : saveError === "ban_pending" ? (zh ? "重试停用" : "Retry disable") : (zh ? "确认停用" : "Confirm disable")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
}
