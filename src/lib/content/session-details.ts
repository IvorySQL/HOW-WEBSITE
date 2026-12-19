import type { SupabaseClient } from "@supabase/supabase-js"
import type { PublishedSession, PublishedSpeaker } from "../db/schema.ts"
import type { PublicContentResult } from "./types.ts"

export type SessionSpeaker = Pick<PublishedSpeaker, "id" | "name" | "name_zh" | "company" | "company_zh" | "title" | "title_zh" | "bio" | "bio_zh" | "avatar_url">
export type SessionDetails = PublishedSession & { speaker: PublishedSpeaker; language?: "en" | "zh" | null; co_speakers?: SessionSpeaker[] }
export function sessionHref(id: string) { return `/sessions/${encodeURIComponent(id)}` }
export async function loadPublishedSession(client: Pick<SupabaseClient, "from">, id: string): Promise<PublicContentResult<SessionDetails>> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return { status: "empty" }
  const { data, error } = await client.from("published_sessions")
    .select("*,speaker:published_speakers!inner(*)").eq("id", id).maybeSingle()
  if (error) return { status: "error", message: "Session is temporarily unavailable." }
  return data ? { status: "ready", data: data as SessionDetails } : { status: "empty" }
}
