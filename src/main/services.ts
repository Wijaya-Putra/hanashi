import { ChildProcess, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

export type Service = { name: string; url: string; cmd: string; args?: string[]; cwd?: string }

const answers = (url: string) => fetch(url, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false)

export type ServiceStatus = 'running' | 'stopped' | 'missing'

// Settings screen: a service that answers is fine, wherever it runs from. Otherwise its program and files must be there.
export async function serviceStatus(s: Service, files: string[]): Promise<ServiceStatus> {
  if (await answers(s.url)) return 'running'
  return [s.cmd, ...files].every((f) => existsSync(f)) ? 'stopped' : 'missing'
}

// Starts the service unless it already answers. Returns the child to stop later, or null if it was already up.
export async function startService(s: Service, timeoutMs = 90_000): Promise<ChildProcess | null> {
  if (await answers(s.url)) return null
  const child = spawn(s.cmd, s.args ?? [], { cwd: s.cwd, windowsHide: true, stdio: 'ignore' })
  const failed = new Promise<never>((_, reject) =>
    child.once('error', (e) => reject(new Error(`${s.name} could not start (${s.cmd}): ${e.message}`))),
  )
  const up = (async () => {
    for (const end = Date.now() + timeoutMs; Date.now() < end; await new Promise((r) => setTimeout(r, 500)))
      if (await answers(s.url)) return
    throw new Error(`${s.name} did not answer at ${s.url} within ${timeoutMs / 1000} s`)
  })()
  try {
    await Promise.race([up, failed])
    return child
  } catch (e) {
    await stopService(child)
    throw e
  }
}

// On Windows kill the whole process tree: Ollama and the voice engine start child programs.
export async function stopService(child: ChildProcess | null) {
  if (!child?.pid || child.exitCode !== null) return
  if (process.platform === 'win32')
    await new Promise((r) => spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).on('close', r))
  else child.kill()
}
