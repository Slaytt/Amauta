import type { ImageUpload } from '@shared/types'

/**
 * Limites de lecture d'image du modèle (Claude 4.7 et suivants) : au-delà,
 * l'API réduit l'image elle-même. On s'y arrête pour ne pas perdre de
 * netteté sur une écriture manuscrite, sans envoyer de pixels inutiles.
 */
const MAX_EDGE = 2576
const MAX_PIXELS = 4784 * 28 * 28
/** Au-delà, la copie est réencodée en JPEG (limite de 10 Mo en base64 de l'API). */
const MAX_PNG_BYTES = 6_500_000
export const MAX_IMAGES = 6

export interface PendingImage {
  id: string
  name: string
  blob: Blob
  /** URL blob: de l'aperçu (à libérer avec URL.revokeObjectURL). */
  url: string
}

export const isImageFile = (f: File) => f.type.startsWith('image/')

/**
 * Prépare une image pour le prof : taille maximale utile, fond blanc (une
 * écriture noire sur fond transparent deviendrait illisible), PNG.
 */
export async function prepareImage(file: File): Promise<PendingImage> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error(`« ${file.name || 'image'} » : format non pris en charge (PNG, JPEG, WebP ou GIF).`)
  }
  const { width, height } = bitmap
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)))
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  let blob = await canvas.convertToBlob({ type: 'image/png' })
  if (blob.size > MAX_PNG_BYTES) blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 })
  return { id: crypto.randomUUID(), name: file.name || 'image', blob, url: URL.createObjectURL(blob) }
}

export async function toUploads(images: PendingImage[]): Promise<ImageUpload[]> {
  return Promise.all(images.map(async (i) => ({ name: i.name, data: new Uint8Array(await i.blob.arrayBuffer()) })))
}

/** Images déposées sur la fenêtre, à joindre au message d'un fil. */
export const ATTACH_EVENT = 'amauta:attach'
export type AttachDetail = { thread: 'main' | 'aside'; files: File[] }
