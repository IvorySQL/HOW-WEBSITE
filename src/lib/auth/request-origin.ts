import { authRequestOrigin } from "./redirect.ts"

/** Validate a browser mutation without mistaking a proxy's internal URL for its public origin. */
export function isSameOriginMutation(request: Request, configuredOrigin?: string): boolean {
  const origin = request.headers.get("origin")
  if (!origin) return false
  try {
    const parsed = new URL(origin)
    if (!["https:", "http:"].includes(parsed.protocol) || parsed.origin !== origin) return false

    // Browsers set this forbidden header from the public request URL, before a
    // reverse proxy rewrites its host or terminates TLS. Page scripts cannot set it.
    const site = request.headers.get("sec-fetch-site")
    if (site) return site === "same-origin"

    // Older clients may omit Fetch Metadata. Use the public Host, or an explicitly
    // configured deployment origin; never trust arbitrary X-Forwarded-* values.
    if (origin === authRequestOrigin(request)) return true
    return !!configuredOrigin && origin === new URL(configuredOrigin).origin
  } catch {
    return false
  }
}
