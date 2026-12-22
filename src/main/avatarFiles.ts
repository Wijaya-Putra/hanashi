import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { readFile, realpath } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { IMAGE_LIMIT_MB, IMAGE_NAME, isSlot } from './avatar'

// The avatar folder is <userData>/avatar. The window reads it only through avatar://images/<file name>.

// The type from the first bytes. The file extension can be wrong.
function imageType(bytes: Uint8Array) {
  const start = Buffer.from(bytes.subarray(0, 12)).toString('latin1')
  if (start.startsWith('\x89PNG\r\n\x1a\n')) return 'png'
  if (/^GIF8[79]a/.test(start)) return 'gif'
  if (/^RIFF[^]{4}WEBP/.test(start)) return 'webp'
}

// Copies an image into the avatar folder and returns its file name. Each image gets a new name, so the window never shows an old one from its cache.
export function addImage(root: string, slot: string, bytes: Uint8Array) {
  if (!isSlot(slot)) throw new Error(`There is no avatar image for "${slot}".`)
  if (bytes.length > IMAGE_LIMIT_MB * 1024 * 1024) throw new Error(`The image is larger than ${IMAGE_LIMIT_MB} MB.`)
  const type = imageType(bytes)
  if (!type) throw new Error('This file is not a PNG, WebP or GIF image.')
  const name = `${slot}-${randomUUID()}.${type}`
  mkdirSync(join(root, 'images'), { recursive: true })
  writeFileSync(join(root, 'images', name), bytes)
  return name
}

export function deleteImages(root: string, names: string[], inUse: string[]) {
  for (const name of names) {
    if (!IMAGE_NAME.test(name) || inUse.includes(name)) continue
    try {
      rmSync(join(root, 'images', name), { force: true })
    } catch {
      // Another program has the file open. It stays, and nothing uses it.
    }
  }
}

const outside = (folder: string, file: string) => {
  const path = relative(folder, file)
  return !path || path.startsWith('..') || isAbsolute(path)
}

// Answers a request of the avatar protocol: read only, and only images inside the folder of the host.
export async function serveAvatar(root: string, { url, method }: { url: string; method: string }) {
  const refuse = (status: number) => new Response(null, { status })
  if (method !== 'GET') return refuse(405)
  const { host, pathname } = new URL(url)
  if (host !== 'images') return refuse(403)
  try {
    const folder = join(root, host)
    const file = resolve(folder, decodeURIComponent(pathname).slice(1))
    if (outside(folder, file)) return refuse(403)
    if (outside(await realpath(folder), await realpath(file))) return refuse(403) // a link to another folder
    const bytes = await readFile(file)
    const type = imageType(bytes)
    if (!type) return refuse(415)
    return new Response(bytes, { headers: { 'Content-Type': `image/${type}`, 'X-Content-Type-Options': 'nosniff' } })
  } catch {
    return refuse(404)
  }
}
