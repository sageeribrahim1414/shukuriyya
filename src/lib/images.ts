import { supabase } from './supabase'

const BUCKET = 'app-files'

/** Shrinks a photo in the browser (max 900px, JPEG) so uploads stay small and fast. */
export async function shrinkImage(file: File, max = 900): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Please choose a JPG, PNG or WebP picture.')
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const w = Math.round(bmp.width * scale)
  const h = Math.round(bmp.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff' // flatten transparency (JPEG has none)
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(bmp, 0, 0, w, h)
  bmp.close()
  const blob: Blob | null = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85))
  if (!blob) throw new Error('Could not process that picture.')
  return blob
}

/** Uploads to the shared file bucket and returns the public web address. */
export async function uploadImage(folder: 'items' | 'company' | 'users', file: File): Promise<string> {
  const blob = await shrinkImage(file)
  const path = `${folder}/${crypto.randomUUID()}.jpg`
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' })
  if (error) throw new Error(error.message.includes('row-level security') ? "You don't have permission to upload pictures here." : error.message)
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
}

/** Best-effort removal of a picture we uploaded earlier (ignored if it is not in our bucket). */
export async function removeImage(url: string | null | undefined) {
  const marker = `/object/public/${BUCKET}/`
  const i = url?.indexOf(marker) ?? -1
  if (!url || i < 0) return
  await supabase.storage.from(BUCKET).remove([decodeURIComponent(url.slice(i + marker.length))])
}
