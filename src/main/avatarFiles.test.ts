import { existsSync, mkdirSync, mkdtempSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { addImage, deleteImages, serveAvatar } from './avatarFiles'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const GIF = Buffer.from('R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==', 'base64')
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([4, 0, 0, 0]), Buffer.from('WEBPVP8 ')])
// <data folder>/avatar with a secret next to it
function folder() {
  const data = mkdtempSync(join(tmpdir(), 'avatar-'))
  writeFileSync(join(data, 'secret.png'), PNG)
  return { data, root: join(data, 'avatar') }
}
const get = (root: string, url: string, method = 'GET') => serveAvatar(root, { url, method })

test.each([
  ['png', PNG, 'image/png'],
  ['webp', WEBP, 'image/webp'],
  ['gif', GIF, 'image/gif'],
])('a %s image is copied into the avatar folder and served from there', async (extension, bytes, type) => {
  const { root } = folder()
  const name = addImage(root, 'listening', bytes)
  expect(name).toMatch(new RegExp(`^listening-[\\w-]+\\.${extension}$`))
  const res = await get(root, `avatar://images/${name}`)
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toBe(type)
  expect(Buffer.from(await res.arrayBuffer())).toEqual(bytes)
})

test('a new image for the same state gets a new name, so the window never shows an old one from its cache', () => {
  const { root } = folder()
  expect(addImage(root, 'happy', PNG)).not.toBe(addImage(root, 'happy', PNG))
})

test.each([
  ['a JPEG', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])],
  ['an SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
  ['a sound file', Buffer.from('RIFF\0\0\0\0WAVEfmt ')],
  ['an empty file', Buffer.alloc(0)],
])('%s is refused by its content, and nothing is copied', (_, bytes) => {
  const { root } = folder()
  expect(() => addImage(root, 'listening', bytes)).toThrow('PNG, WebP or GIF')
  expect(existsSync(root)).toBe(false)
})

test('an image over 20 MB and an unknown state are refused', () => {
  const { root } = folder()
  expect(() => addImage(root, 'listening', Buffer.concat([PNG, Buffer.alloc(20 * 1024 * 1024)]))).toThrow('20 MB')
  expect(() => addImage(root, '../x', PNG)).toThrow()
  expect(existsSync(root)).toBe(false)
})

test.each([
  'avatar://images/..%2F..%2Fsecret.png',
  'avatar://images/..%5C..%5Csecret.png',
  'avatar://images/../../secret.png',
  'avatar://images/',
  'avatar://other/a.png',
  'avatar://images/%E0%A4%A',
  'avatar://images/a.png%00',
])('%s gives no file', async (url) => {
  const { root } = folder()
  addImage(root, 'listening', PNG)
  const res = await get(root, url)
  expect(res.status).toBeGreaterThanOrEqual(400)
  expect(await res.text()).toBe('')
})

test('an absolute path and a link to a folder outside give no file', async () => {
  const { data, root } = folder()
  addImage(root, 'listening', PNG)
  expect((await get(root, `avatar://images/${encodeURIComponent(join(data, 'secret.png'))}`)).status).toBe(403)
  mkdirSync(join(data, 'outside'))
  writeFileSync(join(data, 'outside', 'a.png'), PNG)
  symlinkSync(join(data, 'outside'), join(root, 'images', 'link'), 'junction')
  expect((await get(root, 'avatar://images/link/a.png')).status).toBe(403)
})

test('a file that is no image is not served, also with an image name; a missing file is not found; only reading works', async () => {
  const { root } = folder()
  const name = addImage(root, 'listening', PNG)
  writeFileSync(join(root, 'images', 'page.png'), '<html></html>')
  expect((await get(root, 'avatar://images/page.png')).status).toBe(415)
  expect((await get(root, 'avatar://images/none.png')).status).toBe(404)
  expect((await get(root, `avatar://images/${name}`, 'POST')).status).toBe(405)
})

test('old images are deleted, but not one that is still in use, and nothing outside the folder', () => {
  const { data, root } = folder()
  const [old, used] = [addImage(root, 'listening', PNG), addImage(root, 'happy', GIF)]
  deleteImages(root, [old, used, 'none.png', '../../secret.png'], [used])
  expect(readdirSync(join(root, 'images'))).toEqual([used])
  expect(existsSync(join(data, 'secret.png'))).toBe(true)
})
