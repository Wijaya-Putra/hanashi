import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { addImage, deleteImages, deleteModels, hasCore, importCore, importModel, readModelFile, serveAvatar } from './avatarFiles'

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

const CORE = Buffer.from('/** Live2D Cubism Core */ var Live2DCubismCore = {}')
const MOC = Buffer.from('MOC3\x05\0\0\0')
const REFS = {
  Moc: 'ハル 1.moc3',
  Textures: ['tex/texture_00.png'],
  Expressions: [{ Name: 'happy', File: 'exp/happy.exp3.json' }],
  Motions: { Idle: [{ File: 'idle.motion3.json', Sound: 'idle.wav' }] },
}
// A model folder outside the data folder, as the learner has it.
function modelFolder(refs: object = REFS, files: Record<string, Buffer | string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'model-'))
  const all = { 'ハル.model3.json': JSON.stringify({ Version: 3, FileReferences: refs }), 'ハル 1.moc3': MOC, 'tex/texture_00.png': PNG, 'exp/happy.exp3.json': '{}', 'idle.motion3.json': '{}', 'idle.wav': 'RIFF', 'tool.js': 'alert(1)', ...files }
  for (const [name, content] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), content)
  }
  return dir
}
const modelUrl = (model: string, file: string) => `avatar://models/${model.split('/')[0]}/${file.split('/').map(encodeURIComponent).join('/')}`

test('Cubism Core is copied once and served as a script', async () => {
  const { data, root } = folder()
  expect(hasCore(root)).toBe(false)
  expect((await get(root, 'avatar://core/live2dcubismcore.min.js')).status).toBe(404)
  writeFileSync(join(data, 'live2dcubismcore.min.js'), CORE)
  await importCore(root, join(data, 'live2dcubismcore.min.js'))
  expect(hasCore(root)).toBe(true)
  const res = await get(root, 'avatar://core/live2dcubismcore.min.js')
  expect(res.headers.get('content-type')).toBe('text/javascript')
  expect(Buffer.from(await res.arrayBuffer())).toEqual(CORE)
})

test.each([
  ['another file name', 'live2dcubismcore.js', CORE, 'live2dcubismcore.min.js'],
  ['a file that is not Core', 'live2dcubismcore.min.js', Buffer.from('alert(1)'), 'not Live2D Cubism Core'],
  ['a file that is too large', 'live2dcubismcore.min.js', Buffer.concat([CORE, Buffer.alloc(10 * 1024 * 1024)]), '10 MB'],
])('%s is refused as Cubism Core', async (_, name, bytes, message) => {
  const { data, root } = folder()
  writeFileSync(join(data, name), bytes)
  await expect(importCore(root, join(data, name))).rejects.toThrow(message)
  expect(hasCore(root)).toBe(false)
})

test('only the Core file is served as a script', async () => {
  const { data, root } = folder()
  writeFileSync(join(data, 'live2dcubismcore.min.js'), CORE)
  await importCore(root, join(data, 'live2dcubismcore.min.js'))
  const model = await importModel(root, modelFolder())
  for (const [path, url] of [
    [join(root, 'core', 'other.js'), 'avatar://core/other.js'],
    [join(root, 'models', model.split('/')[0], 'tool.js'), modelUrl(model, 'tool.js')],
    [join(root, 'models', 'live2dcubismcore.min.js'), 'avatar://models/live2dcubismcore.min.js'],
  ]) {
    writeFileSync(path, CORE)
    expect((await get(root, url)).status).toBe(415)
  }
})

test('the files a model needs are copied, so the model works after the original is gone', async () => {
  const { root } = folder()
  const original = modelFolder()
  const model = await importModel(root, original)
  rmSync(original, { recursive: true })
  expect(model).toMatch(/^[\w-]+\/ハル\.model3\.json$/)
  expect(readModelFile(root, model)).toMatchObject({ motions: [{ group: 'Idle', no: 0 }], expressions: ['happy'] })
  for (const [file, type] of [['ハル.model3.json', 'application/json'], ['ハル 1.moc3', 'application/octet-stream'], ['tex/texture_00.png', 'image/png'], ['exp/happy.exp3.json', 'application/json'], ['idle.motion3.json', 'application/json']]) {
    const res = await get(root, modelUrl(model, file))
    expect([file, res.status, res.headers.get('content-type')]).toEqual([file, 200, type])
    expect(res.headers.get('access-control-allow-origin')).toBe('*') // the page has another origin
  }
  expect(readdirSync(join(root, 'models', model.split('/')[0])).sort()).toEqual(['exp', 'idle.motion3.json', 'tex', 'ハル 1.moc3', 'ハル.model3.json'].sort()) // no script, no sound
})

test.each([
  ['a path out of the folder', { ...REFS, Moc: '../secret.moc3' }, {}, 'outside'],
  ['a path out of the folder with backslashes', { ...REFS, Textures: ['tex\\..\\..\\secret.png'] }, {}, 'outside'],
  ['an absolute path', { ...REFS, Moc: 'C:\\secret.moc3' }, {}, 'outside'],
  ['a web address', { ...REFS, Textures: ['https://example.com/a.png'] }, {}, 'outside'],
  ['a missing file', { ...REFS, Physics: 'none.physics3.json' }, {}, 'none.physics3.json'],
  ['a script in place of a motion', { ...REFS, Motions: { Idle: [{ File: 'tool.js' }] } }, {}, 'tool.js'],
  ['a texture that is no image', REFS, { 'tex/texture_00.png': 'text' }, 'texture_00.png'],
  ['a moc3 that is no moc3', REFS, { 'ハル 1.moc3': 'text' }, 'ハル 1.moc3'],
  ['a second model', REFS, { 'b.model3.json': '{}' }, 'more than one'],
  ['a damaged model file', REFS, { 'ハル.model3.json': '{' }, 'Cubism 3 or newer'],
])('a model with %s is refused, and nothing stays in the data folder', async (_, refs, files, message) => {
  const { root } = folder()
  await expect(importModel(root, modelFolder(refs, files))).rejects.toThrow(message)
  expect(existsSync(join(root, 'models')) ? readdirSync(join(root, 'models')) : []).toEqual([])
})

test('a folder without a model, and a link to a folder outside, are refused', async () => {
  const { data, root } = folder()
  await expect(importModel(root, data)).rejects.toThrow('.model3.json')
  const model = modelFolder({ ...REFS, Textures: ['link/secret.png'] })
  symlinkSync(data, join(model, 'link'), 'junction')
  await expect(importModel(root, model)).rejects.toThrow('outside')
})

test('the model copies give no file outside their folder', async () => {
  const { root } = folder()
  const model = await importModel(root, modelFolder())
  for (const file of ['..%2F..%2F..%2Fsecret.png', '..%5C..%5C..%5Csecret.png', '']) expect((await get(root, `avatar://models/${model.split('/')[0]}/${file}`)).status).toBeGreaterThanOrEqual(400)
})

test('old models are deleted, but not the one in use, and nothing outside the folder', async () => {
  const { data, root } = folder()
  const [old, used] = [await importModel(root, modelFolder()), await importModel(root, modelFolder())]
  deleteModels(root, [old, used, '', '../../secret.png', '../images/a.model3.json'], used)
  expect(readdirSync(join(root, 'models'))).toEqual([used.split('/')[0]])
  expect(existsSync(join(data, 'secret.png'))).toBe(true)
  expect(readModelFile(root, old)).toBeUndefined()
  expect(readModelFile(root, '')).toBeUndefined()
})
