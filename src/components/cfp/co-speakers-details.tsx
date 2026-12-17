import Image from "next/image"
import type { CoSpeaker } from "@/lib/cfp/co-speakers"

export function CoSpeakersDetails({ speakers, locale }: { speakers?: CoSpeaker[]; locale: "en" | "zh" }) {
  if (!speakers?.length) return null
  return <section className="mt-4 space-y-3">
    <h4 className="font-medium">{locale === "zh" ? "共同讲者" : "Co-speakers"}</h4>
    {speakers.map((speaker, index) => <div key={index} className="space-y-1 rounded-lg border p-3">
      <p className="font-medium break-words">{speaker.name}</p>
      <p className="text-sm break-words">{speaker.company}</p>
      <p className="text-sm break-all">{speaker.email}</p>
      <p className="text-sm whitespace-pre-wrap break-words">{speaker.bio}</p>
      {speaker.photo && <Image src={`data:image/jpeg;base64,${speaker.photo}`} alt={speaker.name} width={120} height={120} unoptimized className="h-30 w-30 rounded-lg object-contain" />}
    </div>)}
  </section>
}
