import "server-only"

import { createClient } from "@supabase/supabase-js"
import { AccountManagementError } from "@/lib/admin/accounts"

export function createAuthAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SECRET_KEY
  if (!url || !key || url.includes("placeholder") || key.includes("placeholder")) {
    throw new AccountManagementError("not_configured")
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: (input, init) => fetch(input, { ...init, cache: "no-store", signal: AbortSignal.timeout(15000) }),
    },
  })
}
