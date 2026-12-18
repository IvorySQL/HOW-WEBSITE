import Image from "next/image"

const members = [
  { name: "Grant Zhou", organization: "Hornetlabs", country: { en: "Canada", zh: "加拿大" }, photo: "grant-zhou.jpg" },
  { name: "Evan Li (Chao Li)", organization: "Highgo", country: { en: "China", zh: "中国" }, photo: "chao-li.jpg" },
  { name: "Bruce Momjian", organization: "EDB", country: { en: "USA", zh: "美国" }, photo: "bruce-momjian.jpg" },
  { name: "Mark Wong", organization: "pgEdge", country: { en: "USA", zh: "美国" }, photo: "mark-wong.jpg" },
  { name: "Hari Kiran", organization: "OpenSource DB", country: { en: "India", zh: "印度" }, photo: "hari-kiran.jpg" },
  { name: "Bai Guohua", organization: "China PostgreSQL Association", country: { en: "China", zh: "中国" }, photo: "guohua-bai.jpg" },
] as const

export function CFPSelectionTeam({ locale }: { locale: "en" | "zh" }) {
  return (
    <section aria-labelledby="cfp-selection-team-title" className="space-y-6 border-t border-zinc-200 pt-10 dark:border-zinc-800">
      <div className="space-y-4">
        <h2 id="cfp-selection-team-title" className="text-2xl font-semibold text-zinc-950 dark:text-white">
          {locale === "zh" ? "CFP 评审团队" : "CFP Selection Team"}
        </h2>
        <p className="leading-relaxed text-zinc-600 dark:text-zinc-400">
          {locale === "zh"
            ? "CFP 评审团队负责审核投稿、遴选演讲议题、把控大会议程质量，并与讲者保持沟通，共同打造内容丰富、安排合理的大会。"
            : "The CFP Selection Team reviews proposals, selects talks, and ensures the quality of the conference schedule. They also coordinate with speakers to help deliver an engaging, well-balanced program."}
        </p>
      </div>
      <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 md:grid-cols-3">
        {members.map(member => (
          <li key={member.photo} className="min-w-0 rounded-xl border border-zinc-200 bg-white/80 p-6 text-center dark:border-zinc-800 dark:bg-zinc-900/50">
            <Image
              src={`/conference/team/${member.photo}`}
              alt={member.name}
              width={160}
              height={160}
              sizes="160px"
              className="mx-auto mb-5 size-40 rounded-full object-cover object-top"
            />
            <h3 className="text-lg font-semibold text-zinc-950 dark:text-white">{member.name}</h3>
            <p className="mt-2 text-sm text-zinc-700 dark:text-zinc-300">{member.organization}</p>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{member.country[locale]}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}
