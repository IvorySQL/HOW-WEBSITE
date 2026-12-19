import { z } from "zod"
import { isGuestPhoto, prepareGuestPhoto } from "./guest-photo.ts"

export const maxCoSpeakerPhotoBytes = 128 * 1024
export const coSpeakerSchema = z.object({
  name: z.string().trim().min(1).max(128),
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  company: z.string().trim().min(1).max(200),
  bio: z.string().trim().min(1).max(4000),
  photo: z.string().max(Math.ceil(maxCoSpeakerPhotoBytes / 3) * 4)
    .refine(value => isGuestPhoto(value) && atob(value).length <= maxCoSpeakerPhotoBytes).nullable(),
}).strict()
export const coSpeakersSchema = z.array(coSpeakerSchema).max(2)
export type CoSpeaker = z.infer<typeof coSpeakerSchema>
export const prepareCoSpeakerPhoto = (file: File) => prepareGuestPhoto(file, maxCoSpeakerPhotoBytes)
