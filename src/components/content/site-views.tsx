import { OutreachLinks, ProgressView, SponsorshipView } from "./outreach-views"
import { ConferenceFAQ } from "./conference-faq"
import { CFPSelectionTeam } from "./cfp-selection-team"
import Link from "next/link"
import Image from "next/image"
import { home, schedule as sched } from "@/lib/i18n/translations"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { ArrowRight, Calendar, MapPin, Users, Mic, ExternalLink, Megaphone } from "lucide-react"
import { Countdown } from "@/components/countdown"
import { HeroMotion } from "@/components/home/hero-motion"
import { conference, formatConferenceDateRange, getConferenceStartDate } from "@/lib/conference"
import { getCFPState, parseCFPSettings } from "@/lib/cfp/settings"
import { getRegistrationOptions } from "@/lib/registration/settings"
import { contentText } from "@/lib/content/site-content"
import type { ContentBlock, SiteContent } from "@/lib/content/site-content"
import type { PublishedSession, PublishedSponsor, PublicContentResult } from "@/lib/content/types"
import { ContentBlocks, ContentPage, ContentContact, ContentLink } from "@/components/content/content-blocks"
import { PastConferenceCards } from "./past-conference-cards"
import { How2027Logo } from "@/components/layout/how-2027-logo"

export type SiteViewProps = { settings: Record<string, string>; content: SiteContent; locale: "en" | "zh" }

const googleSignInPrivacy: ContentBlock = {
  id: "google-sign-in",
  title: { en: "Google Sign-In and Your Data", zh: "Google 登录与您的数据" },
  body: {
    en: "Google Sign-In is optional. Public conference information is available without an account. If you choose Google Sign-In, HOW 2027 receives your Google account identifier, email address, and basic profile information such as your name and profile photo, when available. We do not request access to your Gmail, Google Drive, contacts, or calendars.",
    zh: "Google 登录为可选方式。无需注册账号即可浏览公开的大会信息。如果您选择使用 Google 登录，HOW 2027 会获取您的 Google 账号标识、邮箱地址，以及 Google 提供的姓名、头像等基本资料。我们不会请求访问您的 Gmail、Google 云端硬盘、通讯录或日历。",
  },
  items: [
    {
      en: "Purpose: We use this information to create or match your conference account, sign you in, and show your account profile. We do not use Google account data for advertising, AI content generation, or model training.",
      zh: "使用目的：这些信息用于创建或匹配大会账号、完成登录及显示账号资料。我们不会将 Google 账号数据用于广告、AI 内容生成或模型训练。",
    },
    {
      en: "Storage and sharing: Supabase provides authentication and cloud storage for the conference website and processes your account information for those services. Google account data is not sold or provided to sponsors, advertisers, or other attendees.",
      zh: "存储与共享：大会官网使用 Supabase 提供认证和云存储，Supabase 为提供这些服务处理您的账号信息。我们不会出售 Google 账号数据，也不会向赞助商、广告商或其他参会者提供这些数据。",
    },
    {
      en: "Retention and deletion: We retain this information to provide your conference account. Use the contact email below to request access, correction, or deletion of your account data. You can also revoke access in your Google Account; revoking access does not delete data already stored by the conference site.",
      zh: "保留与删除：我们为提供大会账号服务而保留这些信息。您可通过下方联系邮箱申请访问、更正或删除账号数据。您也可以在 Google 账号中撤销授权；撤销授权不会自动删除大会官网已保存的数据。",
    },
  ],
  linkUrl: "",
  linkLabel: { en: "", zh: "" },
  imageUrl: "",
  imageAlt: { en: "", zh: "" },
  enabled: true,
}

function CFPAnnouncement({ settings, locale }: Pick<SiteViewProps, "settings" | "locale">) {
  let policy
  try { policy = parseCFPSettings(settings) } catch { return null }
  if (getCFPState(policy) !== "open") return null

  const zh = locale === "zh"
  const deadline = policy.deadline ? `${policy.deadline}T23:59:59+08:00` : null
  return (
    <section aria-labelledby="home-cfp-title" className="border-b border-amber-200 bg-amber-50 text-zinc-950 dark:border-amber-800/70 dark:bg-amber-950 dark:text-white">
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-900 dark:bg-amber-900/65 dark:text-amber-200">
            <Megaphone className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 id="home-cfp-title" className="text-base font-bold sm:text-lg">{zh ? "演讲征稿已开启" : "Call for Proposals is open"}</h2>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm leading-5 text-zinc-700 dark:text-zinc-200">
              <p>{zh ? "无需注册或登录，即可投稿。" : "No account required to submit."}</p>
              {deadline && <p>{zh ? "截止：" : "Deadline: "}<time dateTime={deadline}>
                {new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "Asia/Shanghai" }).format(new Date(deadline))} {zh ? "23:59（北京时间）" : "23:59 (UTC+8)"}
              </time></p>}
            </div>
          </div>
        </div>
        <Link href="/cfp" className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 self-start rounded-lg bg-amber-900 px-4 py-2 text-sm font-semibold text-amber-50 transition-colors hover:bg-amber-950 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-amber-800 sm:self-auto dark:bg-amber-300 dark:text-zinc-950 dark:hover:bg-amber-200 dark:focus-visible:outline-amber-300">
          {zh ? "提交议题" : "Submit a proposal"} <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
        </Link>
      </div>
    </section>
  )
}

export function HomeView({ settings, content, locale, sessions, contentState = "ready" }: SiteViewProps & {
  sessions: PublicContentResult<Pick<PublishedSession, "id">[]>
  contentState?: "ready" | "empty"
}) {
  const heroTitle = settings.hero_title
  const heroTitleZh = settings.hero_title_zh
  const heroSub = settings.hero_subtitle
  const heroSubZh = settings.hero_subtitle_zh
  const date = formatConferenceDateRange(settings.conference_date, locale)
  const location = settings.conference_location
  const locationZh = settings.conference_location_zh
  const venueLine = content.venue.confirmed ? contentText(content.venue.name, locale) : conference.venue[locale]
  const registrationHref = getRegistrationOptions(settings).href
  const pending = locale === "zh" ? "待公布" : "TBA"
  const sessionCount = sessions.status === "ready" ? String(sessions.data.length)
    : sessions.status === "empty" ? pending : locale === "zh" ? "暂不可用" : "Unavailable"

  const stats = [
    { icon: Mic, label: locale === "zh" ? "已公布演讲" : "Published Sessions", value: sessionCount },
    { icon: Users, label: locale === "zh" ? "参会规模" : "Attendance", value: pending },
    { icon: MapPin, label: locale === "zh" ? "地点" : "Location", value: locale === "zh" ? locationZh : location },
    { icon: Calendar, label: locale === "zh" ? "天数" : "Days", value: String(conference.dayCount) },
  ]

  return (
    <div data-content-state={contentState}>
      {contentState === "ready" && <CFPAnnouncement settings={settings} locale={locale} />}
      <section className="relative isolate overflow-hidden bg-zinc-50 text-zinc-950 dark:bg-zinc-950 dark:text-white">
        <HeroMotion />
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(90deg,rgb(248_250_252_/_0.88)_0%,rgb(248_250_252_/_0.6)_42%,rgb(248_250_252_/_0.12)_100%)] dark:bg-[linear-gradient(90deg,rgb(2_6_23_/_0.74)_0%,rgb(2_6_23_/_0.38)_42%,rgb(2_6_23_/_0.06)_100%)]" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-background to-transparent" />
        <div className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-emerald-300 to-transparent dark:via-emerald-800/70" />
        <div className="relative z-10 mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8 lg:py-20">
          <div className="max-w-3xl [overflow-wrap:anywhere]">
            <p className="mb-4 text-base font-medium text-emerald-800 dark:text-emerald-300">{locale === "zh" ? heroTitleZh : heroTitle}</p>
            <h1 className="mb-5 text-5xl font-bold leading-tight tracking-normal text-zinc-950 sm:text-6xl lg:text-7xl dark:text-white">
              {settings.conference_name === "HOW 2027" ? <><span className="sr-only">HOW 2027</span><span aria-hidden="true"><How2027Logo prominent /></span></> : settings.conference_name}
            </h1>
            <p className="mb-7 max-w-2xl whitespace-pre-line text-xl leading-relaxed text-zinc-700 sm:text-2xl dark:text-zinc-200">{locale === "zh" ? heroSubZh : heroSub}</p>
            <div className="mb-7 flex flex-wrap gap-x-6 gap-y-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
              <p className="flex items-center gap-2"><Calendar className="size-4 shrink-0" aria-hidden="true" />{date}</p>
              <p className="flex items-center gap-2"><MapPin className="size-4 shrink-0" aria-hidden="true" />{locale === "zh" ? locationZh : location}</p>
            </div>
            <div className="flex flex-wrap gap-4">
              {registrationHref && <Button size="lg" className="bg-emerald-700 hover:bg-emerald-800 text-white gap-2" nativeButton={false}
                render={<Link href={registrationHref} referrerPolicy="no-referrer" />}>
                {home.registerNow[locale]} <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>}
              <Link href="/schedule">
                <Button size="lg" variant="outline" className="border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-transparent dark:text-zinc-300 dark:hover:bg-zinc-800/50">
                  {sched.title[locale]}
                </Button>
              </Link>
            </div>

            <Countdown target={getConferenceStartDate(settings.conference_date)} locale={locale} />
          </div>
        </div>
      </section>

      <section aria-label={locale === "zh" ? "大会信息" : "Conference facts"} className="border-y border-border bg-background">
        <div className="mx-auto grid max-w-7xl grid-cols-2 gap-y-8 px-4 py-8 sm:px-6 md:grid-cols-4 lg:px-8">
          {stats.map((stat) => (
            <div key={stat.label} className="min-w-0 px-3 text-center [overflow-wrap:anywhere]">
                <stat.icon className="mx-auto mb-2 size-5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                <div className={`${stat.value === "Unavailable" ? "text-base" : "text-2xl"} font-bold text-zinc-950 dark:text-white`}>{stat.value}</div>
                <div className="text-sm text-zinc-600 dark:text-zinc-400">{stat.label}</div>
            </div>
          ))}
        </div>
      </section>

      <div className="mx-auto max-w-7xl space-y-12 px-4 py-12 sm:px-6 lg:px-8">
        <section aria-labelledby="home-about-title" className="max-w-3xl space-y-3">
          <h2 id="home-about-title" className="text-2xl font-semibold">{locale === "zh" ? `关于 ${settings.conference_name}` : `About ${settings.conference_name}`}</h2>
          <p className="leading-relaxed text-muted-foreground">{locale === "zh"
            ? "这是一场聚焦 PostgreSQL、IvorySQL 和开源数据库的技术大会。官网公开提供议程、讲者、参会资讯和征稿信息，无需登录即可浏览。"
            : "This is a technical conference for the PostgreSQL, IvorySQL, and open source database communities. The schedule, speaker information, attendee guide, and call for proposals are public and can be viewed without signing in."}</p>
          <p className="leading-relaxed text-muted-foreground">{locale === "zh"
            ? "Google 登录为可选方式，仅用于创建和登录大会账号。"
            : "Google Sign-In is optional and is used only to create and sign in to a conference account. "}<Link href="/privacy" className="font-medium text-emerald-700 underline underline-offset-4 dark:text-emerald-400">{locale === "zh" ? "查看隐私政策" : "Read our privacy policy"}</Link></p>
        </section>
        <ProgressView content={content} locale={locale} />
        <OutreachLinks content={content} locale={locale} />
        <PastConferenceCards rows={content.pages.about.sections} locale={locale} />
        <ContentBlocks blocks={content.home.sections.map(block => block.id === "cta" ? { ...block, body: { en: [block.body.en, venueLine].filter(Boolean).join("\n"), zh: [block.body.zh, venueLine].filter(Boolean).join("\n") } } : block)} locale={locale} registrationHref={registrationHref} />
        <ConferenceFAQ content={content} locale={locale} />
      </div>
    </div>
  )
}

export function SitePageView({ page, settings, content, locale }: SiteViewProps & { page: keyof SiteContent["pages"] }) {
  const entry = content.pages[page]
  const contactBlock = page === "attend" ? "volunteers" : page === "conduct" ? "report" : page === "privacy" ? "contact" : null
  const email = page === "attend" ? content.contacts.sponsor || settings.contact_email
    : page === "conduct" ? content.contacts.report || settings.contact_email : settings.contact_email
  const showContact = contactBlock && entry.sections.some(block => block.id === contactBlock && block.enabled)
  const pageContent = page === "privacy" ? {
    ...entry,
    sections: [googleSignInPrivacy, ...entry.sections.filter(block => block.id !== googleSignInPrivacy.id)],
  } : entry
  return (
    <ContentPage page={pageContent} locale={locale} pastConferences={page === "about"} markdownBody={page === "attend"} registrationHref={getRegistrationOptions(settings).href}>
      {page === "about" && <CFPSelectionTeam locale={locale} />}
      {page === "attend" && <OutreachLinks content={content} locale={locale} />}
      {showContact && <ContentContact email={email} locale={locale} sponsor={page === "attend"} />}
    </ContentPage>
  )
}

export function VenueView({ content, locale }: SiteViewProps) {
  const title = locale === "zh" ? "会场信息" : "Venue"
  const venue = content.venue
  const name = venue.confirmed
    ? contentText(venue.name, locale) || (locale === "zh" ? "会场待公布" : "Venue to be announced")
    : locale === "zh" ? "会场待公布" : "Venue to be announced"
  const address = venue.confirmed
    ? contentText(venue.address, locale)
    : locale === "zh" ? "具体地址将在会场确认后公布。" : "The address will be published once the venue is confirmed."
  const directions = venue.confirmed ? contentText(venue.directions, locale) : ""

  return (
    <div data-content-state="ready" className="mx-auto max-w-4xl px-4 py-16 [overflow-wrap:anywhere] sm:px-6 lg:px-8">
      <h1 className="mb-8 text-4xl font-bold text-zinc-950 dark:text-white">{title}</h1>
      <section className="space-y-6 border-y border-zinc-200 py-8 dark:border-zinc-800">
        <div className="flex items-start gap-4">
          <MapPin className="mt-1 size-6 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
          <div className="min-w-0 space-y-3">
            <h2 className="whitespace-pre-line text-xl font-semibold text-zinc-950 dark:text-white">{name}</h2>
            {address && <p className="whitespace-pre-line leading-relaxed text-zinc-600 dark:text-zinc-400">{address}</p>}
            {directions && <p className="whitespace-pre-line text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">{directions}</p>}
          </div>
        </div>
        {venue.confirmed && venue.imageUrl && (
          <div className="relative aspect-video w-full">
            <Image src={venue.imageUrl} alt={contentText(venue.imageAlt, locale) || name} fill unoptimized sizes="(max-width: 768px) 100vw, 896px" className="object-contain" />
          </div>
        )}
        {venue.confirmed && venue.mapUrl && (
          <ContentLink href={venue.mapUrl}>{locale === "zh" ? "查看地图" : "View map"}</ContentLink>
        )}
        {!venue.confirmed && <p className="text-sm text-zinc-600 dark:text-zinc-400">{locale === "zh" ? "地图将在会场确认后公布" : "The map will be published once the venue is confirmed"}</p>}
      </section>
    </div>
  )
}

const tiers = ["diamond", "gold", "silver", "bronze"] as const

const tierLabels = {
  diamond: { en: "Diamond", zh: "钻石" },
  gold: { en: "Gold", zh: "金牌" },
  silver: { en: "Silver", zh: "银牌" },
  bronze: { en: "Bronze", zh: "铜牌" },
}

const tierAccents = {
  diamond: "bg-cyan-500",
  gold: "bg-amber-500",
  silver: "bg-zinc-400",
  bronze: "bg-orange-700",
}

export function SponsorsView({ sponsors: result, content, settings, locale, siteError = false }: SiteViewProps & {
  sponsors: PublicContentResult<PublishedSponsor[]>
  siteError?: boolean
}) {
  const site = { status: siteError ? "error" : "ready", content, settings }
  const sponsors = result.status === "ready" ? result.data : []

  return (
    <div data-content-state={result.status} className="mx-auto max-w-5xl px-4 py-16 sm:px-6 lg:px-8">
      <h1 className="mb-4 text-4xl font-bold text-zinc-950 dark:text-white">
        {locale === "zh" ? "赞助商" : "Sponsors"}
      </h1>
      <p className="mb-10 max-w-xl text-zinc-600 dark:text-zinc-400">
        {locale === "zh"
          ? "感谢所有赞助商对 HOW 2027 的支持！"
          : "Thank you to all sponsors for supporting HOW 2027!"}
      </p>

      {site.status === "error" ? (
        <div data-content-state="error" className="mb-12 border-y border-zinc-200 py-5 text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
          {locale === "zh" ? "赞助招募信息暂时无法加载，请稍后再试。" : "Sponsor recruitment information is temporarily unavailable. Please try again later."}
        </div>
      ) : site.content.sponsorRecruitment.enabled && (
        <section data-content-state="ready" className="mb-12 space-y-4 border-y border-emerald-200 bg-emerald-50/70 px-1 py-5 dark:border-emerald-900/60 dark:bg-emerald-950/20 sm:px-5">
          <ContentBlocks blocks={[site.content.sponsorRecruitment]} locale={locale} />
          <ContentContact email={site.content.contacts.sponsor || site.settings.contact_email} locale={locale} sponsor />
        </section>
      )}

      {!siteError && <SponsorshipView content={content} locale={locale} />}
      {result.status === "error" && (
        <div className="border-y border-zinc-200 py-12 text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
          {locale === "zh" ? "赞助商信息暂时无法加载，请稍后再试。" : "Sponsor information is temporarily unavailable. Please try again later."}
        </div>
      )}

      {result.status === "empty" && (
        <div className="border-y border-zinc-200 py-12 text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
          {locale === "zh" ? "首批赞助商将在确认后公布。" : "The first sponsors will be announced once confirmed."}
        </div>
      )}

      {result.status === "ready" && tiers.map((tier) => {
        const tierSponsors = sponsors.filter((sponsor) => sponsor.tier === tier)
        if (tierSponsors.length === 0) return null
        const columns = tier === "diamond" ? "md:grid-cols-2" : tier === "gold" ? "md:grid-cols-2 lg:grid-cols-3" : "md:grid-cols-3 lg:grid-cols-4"

        return (
          <section key={tier} className="mb-14">
            <div className="mb-6 flex items-center gap-3">
              <span className={`size-2.5 ${tierAccents[tier]}`} aria-hidden="true" />
              <h2 className="text-xl font-semibold text-zinc-800 dark:text-zinc-200">{tierLabels[tier][locale]}</h2>
              <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
            </div>
            <div className={`grid grid-cols-2 gap-4 ${columns}`}>
              {tierSponsors.map((sponsor) => (
                <Card key={sponsor.id} className="group border-zinc-200 bg-white/80 transition-colors hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-900/50 dark:hover:border-zinc-600">
                  <CardContent className="flex flex-col items-center p-4 text-center sm:p-6">
                    <div className="sponsor-logo-surface relative mb-4 flex h-24 w-full items-center justify-center overflow-hidden rounded-lg">
                      {sponsor.logo_url ? (
                        <Image src={sponsor.logo_url} alt={sponsor.name} fill unoptimized className="sponsor-logo-image object-contain p-3" />
                      ) : (
                        <span className="text-sm font-bold text-zinc-800 sm:text-lg">{sponsor.name}</span>
                      )}
                    </div>
                    <h3 className="mb-1 text-sm font-medium text-zinc-950 dark:text-white">{sponsor.name}</h3>
                    {sponsor.website_url && (
                      <a href={sponsor.website_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-emerald-700 transition-colors hover:text-emerald-600 dark:text-emerald-400 dark:hover:text-emerald-300">
                        {locale === "zh" ? "访问网站" : "Website"} <ExternalLink className="size-3" />
                      </a>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}
