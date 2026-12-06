import fs from 'fs-extra'
import path from 'path'
import { randomBytes, randomUUID, timingSafeEqual } from 'crypto'

/** Bumped when the shim <-> app contract in endpoint.json changes incompatibly. */
export const ENDPOINT_PROTOCOL = 1

export interface PublishedEndpoint {
  file: string
  token: string
  instanceId: string
}

/**
 * Writes <configDir>/mcp/endpoint.json, which tells the stdio shim where the running app
 * listens and with which token. A new token and instance id are generated on every app
 * launch, so a file left behind by a crash carries no usable credential (plan [C8]).
 */
export async function publishEndpoint(options: {
  configDir: string
  port: number
  appVersion: string
}): Promise<PublishedEndpoint> {
  const dir = path.join(options.configDir, 'mcp')
  const file = path.join(dir, 'endpoint.json')
  const token = randomBytes(32).toString('hex')
  const instanceId = randomUUID()
  const base = `http://127.0.0.1:${options.port}/mcp`
  const body = JSON.stringify(
    {
      url: base,
      healthUrl: `${base}/health`,
      token,
      instanceId,
      pid: process.pid,
      appVersion: options.appVersion,
      protocol: ENDPOINT_PROTOCOL
    },
    null,
    2
  )
  await fs.ensureDir(dir, { mode: 0o700 })
  // Create the temp file with 0600 from the start so the token is never world-readable,
  // then rename over the old file (rename keeps the temp file's mode).
  const temp = path.join(dir, `.endpoint.${instanceId}.tmp`)
  try {
    await fs.writeFile(temp, body, { mode: 0o600, flag: 'wx' })
    await fs.chmod(temp, 0o600)
    await fs.rename(temp, file)
  } catch (error) {
    await fs.remove(temp).catch(() => {})
    throw error
  }
  return { file, token, instanceId }
}

/** Deletes endpoint.json, but only if it still belongs to this instance. */
export async function removeEndpoint(endpoint: PublishedEndpoint): Promise<void> {
  try {
    const data = JSON.parse(await fs.readFile(endpoint.file, 'utf8'))
    if (data?.instanceId === endpoint.instanceId) await fs.remove(endpoint.file)
  } catch {
    /* already gone or unreadable: nothing of ours to remove */
  }
}

/** Constant-time check of an `Authorization: Bearer <token>` header. */
export function tokenMatches(token: string, header: string | string[] | undefined): boolean {
  // An unset (empty) token must never match, not even an empty bearer value.
  if (!token || typeof header !== 'string' || !header.startsWith('Bearer ')) return false
  const provided = Buffer.from(header.slice('Bearer '.length), 'utf8')
  const expected = Buffer.from(token, 'utf8')
  if (provided.length !== expected.length) return false
  return timingSafeEqual(provided, expected)
}
