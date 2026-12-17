import "server-only"
import { loadPublishedSession, type SessionDetails } from "./session-details"

import { getContentMode } from "@/lib/content/mode"
import type {
  AgendaReleasePayload,
  PublishedNewsPost,
  PublishedSession,
  PublishedSiteSettings,
  PublishedSpeaker,
  PublishedSponsor,
  PublicContentResult,
} from "@/lib/content/types"
import { getPublishedMockNews, getPublishedMockSponsors, mockSlots } from "@/lib/mock-data"
import { createPublicContentClient } from "@/lib/supabase/public"
import { defaultSiteSettings } from "@/lib/content/settings"
import type { Locale } from "@/lib/i18n/utils"

const CONTENT_UNAVAILABLE = "Published content is temporarily unavailable."
const MOCK_PUBLISHED_AT = "2026-09-29T00:00:00.000Z"

type MockProfile = {
  full_name: string
  company?: string | null
  bio?: string | null
  bio_zh?: string | null
  photo_url?: string | null
}

type MockSession = {
  id: string
  title: string
  title_zh?: string | null
  abstract: string
  abstract_zh?: string | null
  duration: number
  type: string
  profiles: MockProfile
}

function unavailable<T>(): PublicContentResult<T> {
  return { status: "error", message: CONTENT_UNAVAILABLE }
}

function listResult<T>(rows: T[]): PublicContentResult<T[]> {
  return rows.length > 0 ? { status: "ready", data: rows } : { status: "empty" }
}

function mockSpeakerId(name: string) {
  return `mock-speaker-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")}`
}

function toMockSpeaker(profile: MockProfile, sortOrder = 0): PublishedSpeaker {
  return {
    id: mockSpeakerId(profile.full_name),
    name: profile.full_name,
    name_zh: profile.full_name,
    company: profile.company ?? null,
    company_zh: profile.company ?? null,
    title: null,
    title_zh: null,
    bio: profile.bio ?? null,
    bio_zh: profile.bio_zh ?? null,
    avatar_url: profile.photo_url ?? null,
    sort_order: sortOrder,
    published_at: MOCK_PUBLISHED_AT,
  }
}

function toMockSession(session: MockSession): PublishedSession {
  return {
    id: session.id,
    speaker_id: mockSpeakerId(session.profiles.full_name),
    title: session.title,
    title_zh: session.title_zh ?? null,
    abstract: session.abstract,
    abstract_zh: session.abstract_zh ?? null,
    duration: session.duration,
    type: session.type === "workshop" || session.type === "panel" || session.type === "lightning" ? session.type : "talk",
    slides_url: null,
    video_url: null,
    published_at: MOCK_PUBLISHED_AT,
  }
}

function getMockSessions() {
  const sessions = new Map<string, MockSession>()
  for (const slot of mockSlots) {
    if (slot.sessions) sessions.set(slot.sessions.id, slot.sessions as MockSession)
  }
  return [...sessions.values()]
}

function getMockSpeakers() {
  const speakers = new Map<string, PublishedSpeaker>()
  getMockSessions().forEach((session, index) => {
    const speaker = toMockSpeaker(session.profiles, index)
    speakers.set(speaker.id, speaker)
  })
  return [...speakers.values()]
}

function getMockAgenda(): AgendaReleasePayload {
  return mockSlots.map((slot) => {
    const session = slot.sessions ? toMockSession(slot.sessions as MockSession) : null
    const speaker = slot.sessions ? toMockSpeaker((slot.sessions as MockSession).profiles) : null

    return {
      id: slot.id,
      date: slot.date,
      start_time: slot.start_time,
      end_time: slot.end_time,
      label: slot.label,
      label_zh: slot.label_zh || null,
      type: slot.type === "workshop" ? "session" : slot.type,
      room: slot.room,
      sort_order: slot.sort_order,
      session: session && speaker
        ? {
            id: session.id,
            title: session.title,
            title_zh: session.title_zh,
            abstract: session.abstract,
            abstract_zh: session.abstract_zh,
            duration: session.duration,
            type: session.type,
            slides_url: session.slides_url,
            video_url: session.video_url,
            speaker,
          }
        : null,
    }
  }) as AgendaReleasePayload
}

export async function getPublishedSettings(): Promise<PublicContentResult<PublishedSiteSettings>> {
  if (getContentMode() === "mock") return { status: "ready", data: { ...defaultSiteSettings } }

  try {
    const supabase = createPublicContentClient()
    const { data, error } = await supabase
      .from("site_settings_releases")
      .select("payload")
      .eq("is_current", true)
      .maybeSingle()

    if (error) return unavailable()
    if (!data) return { status: "empty" }
    return { status: "ready", data: data.payload as PublishedSiteSettings }
  } catch {
    return unavailable()
  }
}

export async function getPublishedSpeakers(): Promise<PublicContentResult<PublishedSpeaker[]>> {
  if (getContentMode() === "mock") return listResult(getMockSpeakers())

  try {
    const supabase = createPublicContentClient()
    const { data, error } = await supabase.from("published_speakers").select("*").order("sort_order")
    if (error) return unavailable()
    return listResult((data ?? []) as PublishedSpeaker[])
  } catch {
    return unavailable()
  }
}

export async function getPublishedSessions(): Promise<PublicContentResult<PublishedSession[]>> {
  if (getContentMode() === "mock") return listResult(getMockSessions().map(toMockSession))

  try {
    const supabase = createPublicContentClient()
    const { data, error } = await supabase.from("published_sessions").select("id,speaker_id,title,title_zh,abstract,abstract_zh,duration,type,slides_url,video_url,published_at").order("published_at", { ascending: false })
    if (error) return unavailable()
    return listResult((data ?? []) as PublishedSession[])
  } catch {
    return unavailable()
  }
}

export async function getPublishedSponsors(): Promise<PublicContentResult<PublishedSponsor[]>> {
  if (getContentMode() === "mock") return listResult(getPublishedMockSponsors())

  try {
    const supabase = createPublicContentClient()
    const { data, error } = await supabase.from("published_sponsors").select("*").order("sort_order")
    if (error) return unavailable()
    return listResult((data ?? []) as PublishedSponsor[])
  } catch {
    return unavailable()
  }
}

type NewsArticle = Pick<PublishedNewsPost, "id" | "title" | "content" | "cover_url" | "published_at">
type NewsListEntry = Omit<NewsArticle, "content">

function newsColumns(locale: Locale) {
  const zh = locale === "zh"
  return {
    date: zh ? "published_at_zh" : "published_at_en",
    title: zh ? "title_zh" : "title",
    body: zh ? "content_zh" : "content",
    cover: zh ? "cover_url_zh" : "cover_url_en",
  } as const
}

function localizedMockNews(locale: Locale): NewsArticle[] {
  const columns = newsColumns(locale)
  return getPublishedMockNews().flatMap(post => {
    const date = post[columns.date], title = post[columns.title], content = post[columns.body]
    return date && title && content ? [{ id: post.id, title, content, cover_url: post[columns.cover], published_at: date }] : []
  })
}

export async function getPublishedNews(locale: Locale): Promise<PublicContentResult<NewsListEntry[]>> {
  if (getContentMode() === "mock") {
    return listResult(localizedMockNews(locale).sort((a, b) => b.published_at.localeCompare(a.published_at))
      .map(({ id, title, cover_url, published_at }) => ({ id, title, cover_url, published_at })))
  }

  try {
    const columns = newsColumns(locale)
    const supabase = createPublicContentClient()
    const { data, error } = await supabase.from("published_news_posts")
      .select(`id,title:${columns.title},cover_url:${columns.cover},published_at:${columns.date}`)
      .not(columns.date, "is", null).order(columns.date, { ascending: false }).order("id")
    if (error) return unavailable()
    return listResult((data ?? []) as NewsListEntry[])
  } catch {
    return unavailable()
  }
}

export async function getPublishedNewsPost(id: string, locale: Locale): Promise<PublicContentResult<NewsArticle>> {
  if (getContentMode() === "mock") {
    const post = localizedMockNews(locale).find(row => row.id === id)
    return post ? { status: "ready", data: post } : { status: "empty" }
  }
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) return { status: "empty" }

  try {
    const columns = newsColumns(locale)
    const supabase = createPublicContentClient()
    const { data, error } = await supabase.from("published_news_posts")
      .select(`id,title:${columns.title},content:${columns.body},cover_url:${columns.cover},published_at:${columns.date}`)
      .eq("id", id).not(columns.date, "is", null).maybeSingle()
    if (error) return unavailable()
    return data ? { status: "ready", data: data as NewsArticle } : { status: "empty" }
  } catch {
    return unavailable()
  }
}

export async function getPublishedAgenda(): Promise<PublicContentResult<AgendaReleasePayload>> {
  if (getContentMode() === "mock") return listResult(getMockAgenda())

  try {
    const supabase = createPublicContentClient()
    const { data, error } = await supabase
      .from("agenda_releases")
      .select("payload")
      .eq("is_current", true)
      .maybeSingle()

    if (error) return unavailable()
    if (!data) return { status: "empty" }
    return listResult(data.payload as AgendaReleasePayload)
  } catch {
    return unavailable()
  }
}

export async function getPublishedSession(id: string): Promise<PublicContentResult<SessionDetails>> {
  if (getContentMode() === "mock") {
    const session = getMockSessions().find(session => session.id === id)
    return session ? { status: "ready", data: { ...toMockSession(session), speaker: toMockSpeaker(session.profiles), co_speakers: [] } } : { status: "empty" }
  }
  try { return await loadPublishedSession(createPublicContentClient(), id) }
  catch { return unavailable() }
}
