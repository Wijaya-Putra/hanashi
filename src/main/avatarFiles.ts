import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { IMAGE_LIMIT_MB, IMAGE_NAME, isSlot, MODEL_NAME, readModel, type Model } from './avatar'

// The avatar folder is <userData>/avatar. The window reads it only through avatar://<folder>/<file>.
// images: the avatar images. core: Live2D Cubism Core, the only script. models: one folder for each Live2D model.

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

const CORE = 'live2dcubismcore.min.js'
const CORE_LIMIT_MB = 10
const MODEL_LIMIT_MB = 500

export const hasCore = (root: string) => existsSync(join(root, 'core', CORE))

// Core runs as a script in the window. These checks stop a wrong file, not a changed one: the learner chooses whom to trust.
export async function importCore(root: string, file: string) {
  if (basename(file) !== CORE) throw new Error(`Choose the file ${CORE} from the Core folder of the Cubism SDK for Web.`)
  if ((await stat(file)).size > CORE_LIMIT_MB * 1024 * 1024) throw new Error(`The file is larger than ${CORE_LIMIT_MB} MB.`)
  const bytes = await readFile(file)
  if (!bytes.includes('Live2DCubismCore')) throw new Error('This file is not Live2D Cubism Core.')
  await mkdir(join(root, 'core'), { recursive: true })
  await writeFile(join(root, 'core', CORE), bytes)
}

// The type of a model file, or undefined when it is not one.
function modelFileType(name: string, bytes: Uint8Array) {
  if (/\.json$/i.test(name)) return 'application/json'
  if (/\.moc3$/i.test(name)) return Buffer.from(bytes.subarray(0, 4)).toString('latin1') === 'MOC3' ? 'application/octet-stream' : undefined
  const image = imageType(bytes)
  return image && `image/${image}`
}

const parseModel = (text: string) => readModel(JSON.parse(text.replace(/^\uFEFF/, '')))

// Copies a Live2D model into the avatar folder: its .model3.json file and only the files that this file names. Returns the name for "avatarModel".
export async function importModel(root: string, folder: string) {
  const names = (await readdir(folder)).filter((name) => /\.model3\.json$/i.test(name))
  if (!names.length) throw new Error('There is no .model3.json file in this folder. Choose the folder that has it.')
  if (names.length > 1) throw new Error('There is more than one .model3.json file in this folder.')
  const text = await readFile(join(folder, names[0]), 'utf-8')
  let model: Model
  try {
    model = parseModel(text)
  } catch {
    throw new Error(`${names[0]} is damaged, or it is not a Live2D model of Cubism 3 or newer.`)
  }
  const id = `model-${randomUUID()}`
  const copy = join(root, 'models', id)
  let size = 0
  try {
    for (const name of [names[0], ...model.files]) {
      const file = resolve(folder, name)
      const leaves = `The model uses a file outside its folder: ${name}`
      if (name.includes(':') || outside(folder, file)) throw new Error(leaves)
      const real = await realpath(file).catch(() => Promise.reject(new Error(`The model needs a file that is missing: ${name}`)))
      if (outside(await realpath(folder), real)) throw new Error(leaves) // a link to another folder
      size += (await stat(real)).size
      if (size > MODEL_LIMIT_MB * 1024 * 1024) throw new Error(`The model is larger than ${MODEL_LIMIT_MB} MB.`)
      const bytes = await readFile(real)
      if (!modelFileType(name, bytes)) throw new Error(`The model has a file that Hanashi can't use: ${name}`)
      await mkdir(dirname(join(copy, name)), { recursive: true })
      await writeFile(join(copy, name), bytes)
    }
  } catch (e) {
    await rm(copy, { recursive: true, force: true })
    throw e
  }
  return `${id}/${names[0]}`
}

// The model of the settings, or undefined when there is none or its file is gone.
export function readModelFile(root: string, model: string) {
  if (!MODEL_NAME.test(model)) return undefined
  try {
    return parseModel(readFileSync(join(root, 'models', model), 'utf-8'))
  } catch {
    return undefined
  }
}

export function deleteModels(root: string, models: string[], inUse: string) {
  for (const model of models) {
    if (!MODEL_NAME.test(model) || model === inUse) continue
    try {
      rmSync(join(root, 'models', dirname(model)), { recursive: true, force: true })
    } catch {
      // Another program has a file open. It stays, and nothing uses it.
    }
  }
}

// The content type of a file in the avatar folder, or undefined when the window must not get it.
function servedType(host: string, file: string, bytes: Uint8Array) {
  if (host === 'models') return modelFileType(file, bytes)
  if (host === 'core') return basename(file) === CORE ? 'text/javascript' : undefined
  const image = imageType(bytes)
  return image && `image/${image}`
}

// Answers a request of the avatar protocol: read only, and only files of the right type inside the folder of the host.
export async function serveAvatar(root: string, { url, method }: { url: string; method: string }) {
  const refuse = (status: number) => new Response(null, { status })
  if (method !== 'GET') return refuse(405)
  const { host, pathname } = new URL(url)
  if (!['images', 'core', 'models'].includes(host)) return refuse(403)
  try {
    const folder = join(root, host)
    const file = resolve(folder, decodeURIComponent(pathname).slice(1))
    if (outside(folder, file)) return refuse(403)
    if (outside(await realpath(folder), await realpath(file))) return refuse(403) // a link to another folder
    const bytes = await readFile(file)
    const type = servedType(host, file, bytes)
    if (!type) return refuse(415)
    const headers = new Headers({ 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' })
    if (host === 'models') headers.set('Access-Control-Allow-Origin', '*') // the window fetches these from another origin
    return new Response(bytes, { headers })
  } catch {
    return refuse(404)
  }
}
