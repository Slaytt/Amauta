// Images jointes aux messages du chat (par exemple la copie d'écran d'un
// exercice rédigé sur tablette). Le renderer les met déjà à la bonne taille
// (fond blanc, PNG ou JPEG) ; ici on les vérifie et on les range dans
// `<projet>/attachments/` pour que l'historique du chat les affiche.

import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { today } from '@shared/text'
import type { ImageUpload } from '@shared/types'

export const ATTACHMENTS_DIR = 'attachments'
export const MAX_IMAGES = 6
/** 10 Mo en base64 au plus par image côté API. */
const MAX_IMAGE_BYTES = 7_000_000

export interface SavedImage {
  file: string
  mediaType: 'image/png' | 'image/jpeg'
  base64: string
}

const PNG = [0x89, 0x50, 0x4e, 0x47]
const JPEG = [0xff, 0xd8, 0xff]
const starts = (data: Uint8Array, magic: number[]) => magic.every((b, i) => data[i] === b)

/** Vérifie les images (format réel, poids, nombre) et les enregistre dans le projet. */
export function saveImages(projectDir: string, uploads: ImageUpload[]): SavedImage[] {
  if (uploads.length > MAX_IMAGES) throw new Error(`${MAX_IMAGES} images au plus par message.`)
  const checked = uploads.map((u) => {
    const data = u.data instanceof Uint8Array ? u.data : new Uint8Array(u.data)
    const mediaType = starts(data, PNG) ? 'image/png' : starts(data, JPEG) ? 'image/jpeg' : null
    if (!mediaType) throw new Error(`« ${u.name} » n'est pas une image PNG ou JPEG.`)
    if (data.byteLength > MAX_IMAGE_BYTES) throw new Error(`« ${u.name} » est trop lourde.`)
    return { data, mediaType } as const
  })
  if (!checked.length) return []
  const dir = join(projectDir, ATTACHMENTS_DIR)
  mkdirSync(dir, { recursive: true })
  return checked.map(({ data, mediaType }) => {
    const file = `${today()}-${randomBytes(4).toString('hex')}.${mediaType === 'image/png' ? 'png' : 'jpg'}`
    writeFileSync(join(dir, file), data)
    return { file, mediaType, base64: Buffer.from(data).toString('base64') }
  })
}
