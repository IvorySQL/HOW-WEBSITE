import type { SupabaseClient } from "@supabase/supabase-js"
import { AccountManagementError, beginAccountDisable, disabledAccountResult, type AccountDisableInput } from "./accounts.ts"

type AuthAdminClient = Pick<SupabaseClient, "rpc"> & {
  auth: { admin: Pick<SupabaseClient["auth"]["admin"], "updateUserById"> }
}

// The caller must authenticate as an admin. The database independently checks
// that identity before committing the disable and its audit record.
export async function disableManagedAccount(client: Pick<SupabaseClient, "rpc">, admin: AuthAdminClient, input: AccountDisableInput) {
  const disabled = await beginAccountDisable(client, input)
  if (disabled.authBanConfirmedAt) return disabled

  // Fail closed: never undo the database block when Auth or the network fails.
  // Retrying finishes the same operation without adding another audit record.
  try {
    const result = await admin.auth.admin.updateUserById(disabled.id, { ban_duration: "876000h" })
    if (result.error || result.data.user?.id !== disabled.id) throw new Error("ban_failed")
    const { data, error } = await admin.rpc("confirm_managed_account_disabled", { p_account_id: disabled.id })
    const confirmed = disabledAccountResult.safeParse(data)
    if (error || !confirmed.success || confirmed.data.id !== disabled.id || !confirmed.data.authBanConfirmedAt) {
      throw new Error("confirmation_failed")
    }
    return confirmed.data
  } catch {
    throw new AccountManagementError("ban_pending")
  }
}
