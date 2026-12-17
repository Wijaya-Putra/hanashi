import { createServer, Server } from 'node:http'
import { AddressInfo } from 'node:net'
import { afterEach, expect, test } from 'vitest'
import { TurnEngine } from './engine'

let server: Server | undefined
afterEach(() => server?.close())

// Fake Ollama: replies with a canned line per call.
async function fakeOllama(replies: string[]) {
  let n = 0
  server = createServer((req, res) => {
    req.resume().on('end', () => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ message: { role: 'assistant', content: replies[n++] } }))
    })
  })
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

test('partner greets first with a question', async () => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(['こんにちは！お名前は？']), model: 'x' })
  await e.start()
  expect(e.transcript).toEqual([{ role: 'partner', text: 'こんにちは！お名前は？' }])
})

test('a typed line gets a reply in the transcript', async () => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(['こんにちは！', 'いいですね。どこですか？']), model: 'x' })
  await e.start()
  await e.say('東京に住んでいます。')
  expect(e.transcript.map((l) => [l.role, l.text])).toEqual([
    ['partner', 'こんにちは！'],
    ['user', '東京に住んでいます。'],
    ['partner', 'いいですね。どこですか？'],
  ])
})

test('a down model service gives a clear error and no crash', async () => {
  const e = new TurnEngine({ ollamaUrl: 'http://127.0.0.1:1', model: 'x' })
  await e.start()
  expect(e.transcript).toHaveLength(1)
  expect(e.transcript[0].role).toBe('error')
  expect(e.transcript[0].text).toMatch(/Ollama/)
})
