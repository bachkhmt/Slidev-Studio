import { expect, it, vi } from 'vitest'
import fs from 'fs-extra'
import path from 'path'
import os from 'os'
it('honors log level, redacts secrets and rotates without blocking the caller', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-log-'))
  vi.stubEnv('SLIDEV_STUDIO_CONFIG_DIR', root)
  try {
    vi.resetModules()
    const { configureDiagnostics, diag, flushDiagnostics } = await import('../electron/utils/diag')
    configureDiagnostics(() => 'error')
    diag('ignored', {}, 'info')
    diag('failed', {
      token: 'private-value',
      password: 'private-password',
      url: 'http://localhost:3030/?password=hidden-url-secret'
    })
    await flushDiagnostics()
    const file = path.join(root, 'logs', 'main.log'),
      first = await fs.readFile(file, 'utf8')
    expect(first).not.toContain('ignored')
    expect(first).not.toContain('private-value')
    expect(first).not.toContain('hidden-url-secret')
    expect(first).toContain('[redacted]')
    await fs.writeFile(file, 'x'.repeat(5 * 1024 * 1024))
    diag('next-error')
    await flushDiagnostics()
    expect((await fs.stat(`${file}.1`)).size).toBe(5 * 1024 * 1024)
    expect(await fs.readFile(file, 'utf8')).toContain('next-error')
  } finally {
    vi.unstubAllEnvs()
    await fs.remove(root)
  }
})
