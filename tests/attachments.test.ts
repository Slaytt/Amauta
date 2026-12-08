import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { saveImages } from '../src/main/attachments'
import { attachmentUrl, resolveFigureRequest } from '../src/main/figures'

let tmp: string
const projectDir = (slug: string) => join(tmp, slug)
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'amauta-att-'))
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

describe('images jointes', () => {
  it('enregistre les PNG et JPEG dans attachments/ et les sert', () => {
    const [a, b] = saveImages(projectDir('p'), [
      { name: 'copie.png', data: png },
      { name: 'photo.jpg', data: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9]) }
    ])
    expect(a.mediaType).toBe('image/png')
    expect(b.mediaType).toBe('image/jpeg')
    expect(a.file).toMatch(/^\d{4}-\d{2}-\d{2}-[0-9a-f]{8}\.png$/)
    expect(readFileSync(join(projectDir('p'), 'attachments', a.file))).toEqual(Buffer.from(png))
    expect(Buffer.from(a.base64, 'base64')).toEqual(Buffer.from(png))
    const served = resolveFigureRequest(attachmentUrl('p', b.file), projectDir)
    expect(served && existsSync(served)).toBe(true)
    expect(resolveFigureRequest('amauta-fig://attachment/p/..%2Fproject.yaml', projectDir)).toBeNull()
  })

  it('refuse ce qui n’est pas une image et les messages trop chargés', () => {
    expect(() => saveImages(projectDir('p'), [{ name: 'x.png', data: new Uint8Array([60, 104, 116]) }])).toThrow(/PNG ou JPEG/)
    expect(() => saveImages(projectDir('p'), Array.from({ length: 7 }, () => ({ name: 'a', data: png })))).toThrow(/6 images/)
    expect(existsSync(join(projectDir('p'), 'attachments'))).toBe(false)
  })
})
