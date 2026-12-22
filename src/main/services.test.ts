import { createServer } from 'node:http'
import { AddressInfo } from 'node:net'
import { expect, test } from 'vitest'
import { serviceStatus, startService, stopService } from './services'

async function freePort() {
  const s = createServer()
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  const port = (s.address() as AddressInfo).port
  await new Promise((r) => s.close(r))
  return port
}

// A fake model service: a child process that answers HTTP 200 on the port.
const fake = (port: number) => ({
  name: 'Fake',
  url: `http://127.0.0.1:${port}`,
  cmd: process.execPath,
  args: ['-e', `require('http').createServer((q,r)=>r.end('ok')).listen(${port},'127.0.0.1')`],
})

const answers = (url: string) => fetch(url).then(() => true, () => false)

test('starts a service that is down, waits until it answers, and stops it', async () => {
  const s = fake(await freePort())
  const child = await startService(s)
  expect(child).not.toBeNull()
  expect(await answers(s.url)).toBe(true)
  await stopService(child)
  await new Promise((r) => setTimeout(r, 300))
  expect(await answers(s.url)).toBe(false)
})

test('leaves a service alone that already answers', async () => {
  const s = fake(await freePort())
  const first = await startService(s)
  expect(await startService(s)).toBeNull()
  await stopService(first)
})

test('a missing program gives a clear error', async () => {
  const s = { ...fake(await freePort()), name: 'Voice engine', cmd: 'C:/no/such/run.exe' }
  await expect(startService(s)).rejects.toThrow(/Voice engine.*no\/such/)
})

test('a service that never answers times out with a clear error', async () => {
  const s = { ...fake(await freePort()), args: ['-e', 'setTimeout(()=>{},60000)'] }
  await expect(startService(s, 1000)).rejects.toThrow(/Fake.*did not answer/)
})

test('the status of a service: running, installed but down, or a file is missing', async () => {
  const s = fake(await freePort())
  expect(await serviceStatus(s, [process.execPath])).toBe('stopped')
  expect(await serviceStatus(s, ['C:/no/such/model.bin'])).toBe('missing')
  expect(await serviceStatus({ ...s, cmd: 'C:/no/such/run.exe' }, [])).toBe('missing')
  const child = await startService(s)
  expect(await serviceStatus(s, ['C:/no/such/model.bin'])).toBe('running') // started from another folder
  await stopService(child)
})
