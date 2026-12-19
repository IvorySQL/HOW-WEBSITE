import type { Metadata } from "next"
import { cookies } from "next/headers"
import Image from "next/image"
import Link from "next/link"
import { notFound } from "next/navigation"
import { cache } from "react"
import { Clock, Download, Video } from "lucide-react"
import { getPublishedSession } from "@/lib/content/public"
import { sessionHref, type SessionSpeaker } from "@/lib/content/session-details"
import { getLocale } from "@/lib/i18n/utils"
import { topicLabels } from "@/lib/notifications"
import { indexingEnabled, siteOrigin } from "@/lib/seo/metadata"

const loadSession = cache(getPublishedSession)
type Props = { params: Promise<{ id: string }> }
async function loadPage(params: Props["params"]) {
  const [{ id }, cookieStore] = await Promise.all([params, cookies()])
  return { result: await loadSession(id), locale: getLocale(cookieStore.get("lang")?.value) }
}
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { result, locale } = await loadPage(params)
  if (result.status !== "ready") return { robots: { index: false, follow: false } }
  const session = result.data
  const title = `${locale === "zh" ? session.title_zh || session.title : session.title} | HOW 2027`
  const description = (locale === "zh" ? session.abstract_zh || session.abstract : session.abstract).slice(0, 180)
  const url = `${siteOrigin()}${sessionHref(session.id)}`
  return { title, description, alternates: { canonical: url }, robots: { index: indexingEnabled(), follow: true },
    openGraph: { title, description, url, type: "article" }, twitter: { card: "summary", title, description } }
}
function mediaUrl(value: string | null) {
  if (!value) return null
  try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) ? url.href : null } catch { return null }
}
function SpeakerProfile({ speaker, zh, primary }: { speaker: SessionSpeaker; zh: boolean; primary: boolean }) {
  const name = zh ? speaker.name_zh || speaker.name : speaker.name
  const bio = zh ? speaker.bio_zh || speaker.bio : speaker.bio
  const company = zh ? speaker.company_zh || speaker.company : speaker.company
  const title = zh ? speaker.title_zh || speaker.title : speaker.title
  return <section className="flex flex-col gap-5 rounded-xl border p-6 sm:flex-row">
    {speaker.avatar_url && <Image src={speaker.avatar_url} alt={name} width={112} height={112} unoptimized className="size-28 shrink-0 rounded-xl object-cover" />}
    <div className="min-w-0 space-y-2">
      <p className="text-xs font-medium text-muted-foreground">{primary ? (zh ? "主讲者" : "Primary speaker") : (zh ? "共同讲者" : "Co-speaker")}</p>
      <h3 className="break-words text-xl font-semibold">{name}</h3>
      {(title || company) && <p className="break-words text-sm text-muted-foreground">{[title, company].filter(Boolean).join(" · ")}</p>}
      {bio && <p className="whitespace-pre-wrap break-words leading-relaxed">{bio}</p>}
    </div>
  </section>
}
export default async function SessionPage({ params }: Props) {
  const { result, locale } = await loadPage(params)
  if (result.status === "empty") notFound()
  if (result.status === "error") return <div role="alert" className="mx-auto max-w-4xl px-4 py-16">{locale === "zh" ? "议题暂时无法加载，请稍后再试。" : "This session is temporarily unavailable. Please try again later."}</div>
  const session = result.data
  const zh = locale === "zh"
  const slides = mediaUrl(session.slides_url), video = mediaUrl(session.video_url)
  return <article className="mx-auto max-w-4xl space-y-10 px-4 py-12 sm:px-6">
    <Link href="/schedule" className="text-sm underline underline-offset-4">{zh ? "查看大会议程" : "View conference schedule"}</Link>
    <header className="space-y-5 border-b pb-8">
      <p className="text-sm font-medium text-muted-foreground">HOW 2027 · {topicLabels[session.type]?.[zh ? 0 : 1] || session.type}</p>
      <h1 className="break-words text-3xl font-bold leading-tight sm:text-5xl">{zh ? session.title_zh || session.title : session.title}</h1>
      <div className="flex flex-wrap items-center gap-5 text-sm text-muted-foreground">
        <span className="flex items-center gap-2"><Clock className="size-4" />{session.duration} {zh ? "分钟" : "minutes"}</span>
        {session.language && <span>{session.language === "zh" ? "中文" : "English"}</span>}
      </div>
    </header>
    <section className="space-y-4">
      <h2 className="text-2xl font-semibold">{zh ? "议题简介" : "About this session"}</h2>
      <p className="whitespace-pre-wrap break-words leading-relaxed">{zh ? session.abstract_zh || session.abstract : session.abstract}</p>
    </section>
    <section className="space-y-4">
      <h2 className="text-2xl font-semibold">{zh ? "讲者" : "Speakers"}</h2>
      <SpeakerProfile speaker={session.speaker} zh={zh} primary />
      {(session.co_speakers ?? []).map((speaker, index) => <SpeakerProfile key={`${speaker.id}:${index}`} speaker={speaker} zh={zh} primary={false} />)}
    </section>
    {(slides || video) && <section className="space-y-4 border-t pt-8">
      <h2 className="text-2xl font-semibold">{zh ? "演讲资料" : "Session resources"}</h2>
      <div className="flex flex-wrap gap-6">
        {slides && <a href={slides} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 underline underline-offset-4"><Download className="size-4" />{zh ? "查看演讲幻灯片" : "View slides"}</a>}
        {video && <a href={video} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 underline underline-offset-4"><Video className="size-4" />{zh ? "观看演讲录像" : "Watch recording"}</a>}
      </div>
    </section>}
  </article>
}
