const maxGuestPhotoBytes = 512 * 1024
export const maxGuestPhotoTextLength = Math.ceil(maxGuestPhotoBytes / 3) * 4

export function isGuestPhoto(value: string) {
  if (value.length > maxGuestPhotoTextLength || !value.startsWith("/9j/")) return false
  try {
    const bytes = atob(value)
    return bytes.length <= maxGuestPhotoBytes && bytes.endsWith("\xff\xd9") && btoa(bytes) === value
  } catch { return false }
}

export async function prepareGuestPhoto(file: File, maxBytes = maxGuestPhotoBytes) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size === 0 || file.size > 5 * 1024 * 1024) {
    throw new Error("invalid_photo")
  }
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, (maxBytes < maxGuestPhotoBytes ? 600 : 1024) / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext("2d", { alpha: false })
    if (!context) throw new Error("invalid_photo")
    context.fillStyle = "#fff"
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.86, 0.72, 0.55]) {
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", quality))
      if (blob?.type === "image/jpeg" && blob.size <= maxBytes) {
        const bytes = new Uint8Array(await blob.arrayBuffer())
        let binary = ""
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
        return btoa(binary)
      }
    }
    throw new Error("invalid_photo")
  } finally { bitmap.close() }
}
