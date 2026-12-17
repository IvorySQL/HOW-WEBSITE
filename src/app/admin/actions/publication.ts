"use server"

import { revalidatePath, updateTag } from "next/cache"
import { sessionHref } from "@/lib/content/session-details"
import { requireAdmin } from "@/lib/auth/require-admin"
import { createServerSupabase } from "@/lib/supabase/server"
import { validateSettingsDraft } from "@/lib/content/settings"
import { PUBLIC_CONTENT_CACHE_TAG } from "@/lib/content/cache-policy"

export type PublicationActionResult =
  | { ok: true; id: string }
  | { ok: false; message: string }

type RpcName =
  | "publish_speaker"
  | "unpublish_speaker"
  | "publish_session"
  | "unpublish_session"
  | "publish_sponsor"
  | "unpublish_sponsor"
  | "set_news_locale_publication"
  | "unpublish_news_post"
  | "publish_agenda"
  | "rollback_agenda_release"
  | "publish_site_settings"
  | "rollback_site_settings_release"

const SAFE_ACTION_ERROR = "操作失败，请稍后重试。Action failed. Please try again."

async function runPublicationAction(
  rpcName: RpcName,
  args: Record<string, string | boolean | null> | undefined,
  paths: string[]
): Promise<PublicationActionResult> {
  try {
    await requireAdmin()
    const supabase = await createServerSupabase()
    if (rpcName === "publish_site_settings") {
      const draft = await supabase.from("site_settings").select("key,value")
      if (draft.error || !draft.data || validateSettingsDraft(Object.fromEntries(draft.data.map(row => [row.key, row.value])))) return { ok: false, message: SAFE_ACTION_ERROR }
    }
    const { data, error } = args
      ? await supabase.rpc(rpcName, args)
      : await supabase.rpc(rpcName)

    if (error || typeof data !== "string") return { ok: false, message: SAFE_ACTION_ERROR }

    updateTag(PUBLIC_CONTENT_CACHE_TAG)
    paths.forEach((path) => revalidatePath(path))
    if (rpcName === "publish_site_settings" || rpcName === "rollback_site_settings_release") revalidatePath("/", "layout")
    return { ok: true, id: data }
  } catch {
    return { ok: false, message: SAFE_ACTION_ERROR }
  }
}

export async function publishSpeaker(id: string) {
  return runPublicationAction("publish_speaker", { p_speaker_id: id }, ["/admin/speakers", "/speakers", "/schedule"])
}

export async function unpublishSpeaker(id: string) {
  return runPublicationAction("unpublish_speaker", { p_speaker_id: id }, ["/admin/speakers", "/speakers", "/schedule"])
}

export async function publishSession(id: string) {
  return runPublicationAction("publish_session", { p_session_id: id }, ["/admin/sessions", "/speakers", "/schedule", sessionHref(id), "/"])
}

export async function unpublishSession(id: string) {
  return runPublicationAction("unpublish_session", { p_session_id: id }, ["/admin/sessions", "/schedule", sessionHref(id), "/"])
}

export async function publishSponsor(id: string) {
  return runPublicationAction("publish_sponsor", { p_sponsor_id: id }, ["/admin/sponsors", "/sponsors"])
}

export async function unpublishSponsor(id: string) {
  return runPublicationAction("unpublish_sponsor", { p_sponsor_id: id }, ["/admin/sponsors", "/sponsors"])
}

export async function setNewsLocalePublication(id: string, locale: "en" | "zh", publish: boolean) {
  if ((locale !== "en" && locale !== "zh") || typeof publish !== "boolean") return { ok: false, message: SAFE_ACTION_ERROR } as const
  return runPublicationAction(
    "set_news_locale_publication",
    { p_post_id: id, p_locale: locale, p_publish: publish },
    ["/admin/updates", "/updates", `/updates/${encodeURIComponent(id)}`, "/"]
  )
}

export async function unpublishNewsPost(id: string) {
  return runPublicationAction("unpublish_news_post", { p_post_id: id }, ["/admin/updates", "/updates", `/updates/${encodeURIComponent(id)}`, "/"])
}

export async function publishAgenda() {
  return runPublicationAction("publish_agenda", undefined, ["/admin/agenda", "/schedule", "/"])
}

export async function rollbackAgenda(releaseId: string) {
  return runPublicationAction("rollback_agenda_release", { p_release_id: releaseId }, ["/admin/agenda", "/schedule", "/"])
}

export async function publishSiteSettings() {
  return runPublicationAction("publish_site_settings", undefined, ["/", "/admin/settings", "/cfp", "/about", "/attend", "/venue", "/sponsors", "/privacy", "/code-of-conduct"])
}

export async function rollbackSiteSettings(releaseId: string) {
  return runPublicationAction("rollback_site_settings_release", { p_release_id: releaseId }, ["/", "/admin/settings", "/cfp", "/about", "/attend", "/venue", "/sponsors", "/privacy", "/code-of-conduct"])
}

export async function refreshSessionMedia(id: string) {
  try {
    await requireAdmin()
    updateTag(PUBLIC_CONTENT_CACHE_TAG)
    revalidatePath(sessionHref(id))
    return { ok: true }
  } catch { return { ok: false } }
}
