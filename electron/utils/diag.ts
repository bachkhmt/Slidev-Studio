import fs from 'fs-extra'
import path from 'path'
import os from 'os'
type Level = 'error' | 'info' | 'debug'
let readLevel: () => Level = () => 'info'
export function configureDiagnostics(provider: () => Level): void {
  readLevel = provider
}
const logPath = path.join(
  process.env.SLIDEV_STUDIO_CONFIG_DIR || path.join(os.homedir(), '.slidev-studio'),
  'logs',
  'main.log'
)
const levels = { error: 0, info: 1, debug: 2 }
let warned = false,
  pending = 0
let queue = Promise.resolve()
export function flushDiagnostics(): Promise<void> {
  return queue
}
export function diag(
  event: string,
  details: Record<string, unknown> = {},
  level: Level = /error|timeout|blocked|failed/.test(event) ? 'error' : 'info'
): void {
  if (levels[level] > levels[readLevel()] || pending >= 1000) return
  const clean = JSON.stringify(
    { time: new Date().toISOString(), event, level, pid: process.pid, ppid: process.ppid, ...details },
    (key, value) =>
      /password|token|secret/i.test(key)
        ? '[redacted]'
        : typeof value === 'string'
          ? value.replace(/([?&]password=)[^\s&#]*/gi, '$1[redacted]')
          : value
  )
  pending++
  queue = queue
    .then(async () => {
      await fs.ensureDir(path.dirname(logPath))
      const stat = await fs.stat(logPath).catch(() => null)
      if (stat && stat.size >= 5 * 1024 * 1024) {
        await fs.remove(`${logPath}.3`)
        for (let i = 2; i >= 1; i--)
          if (await fs.pathExists(`${logPath}.${i}`)) await fs.rename(`${logPath}.${i}`, `${logPath}.${i + 1}`)
        await fs.rename(logPath, `${logPath}.1`)
      }
      await fs.appendFile(logPath, `${clean}\n`, { encoding: 'utf8', mode: 0o600 })
    })
    .catch(() => {
      if (!warned) {
        warned = true
        console.warn('[Slidev Studio] Không thể ghi log chẩn đoán')
      }
    })
    .finally(() => {
      pending--
    })
}
