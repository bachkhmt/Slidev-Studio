async function main() {
  const [{ request }, { readFile }, { homedir }, { join }, { createInterface }] = await Promise.all([
    import('node:http'),
    import('node:fs/promises'),
    import('node:os'),
    import('node:path'),
    import('node:readline')
  ])
  const endpointFile = join(
    process.env.SLIDEV_STUDIO_CONFIG_DIR || join(homedir(), '.slidev-studio'),
    'mcp',
    'endpoint.json'
  )
  const appMajor = '1'
  const endpointProtocol = 1
  const versions = new Set(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05', '2024-10-07'])
  const timeoutOverride = Number(process.env.SLIDEV_STUDIO_MCP_REQUEST_TIMEOUT_MS)
  const timeoutMs = Number.isSafeInteger(timeoutOverride) && timeoutOverride > 0 ? timeoutOverride : 100_000
  let protocolVersion

  class Retry extends Error {}
  class ShimError extends Error {}

  function send(url, method, headers, body, timeout) {
    return new Promise((resolve, reject) => {
      let connected = false
      const req = request(url, { method, headers, agent: false }, (res) => {
        if (method === 'POST' && body.notification) {
          res.resume()
          resolve({ status: res.statusCode })
          return
        }
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.once('error', reject)
        res.once('end', () => resolve({ status: res.statusCode, json: Buffer.concat(chunks).toString('utf8') }))
      })
      req.once('socket', (socket) => {
        if (socket.connecting)
          socket.once('connect', () => {
            connected = true
          })
        else connected = true
      })
      req.once('error', (error) => {
        reject(!connected && error.code === 'ECONNREFUSED' ? new Retry() : error)
      })
      const timer = setTimeout(
        () => req.destroy(new ShimError('MCP request timeout; request was not retried.')),
        timeout
      )
      req.once('close', () => clearTimeout(timer))
      req.end(body?.json)
    })
  }

  async function verifiedEndpoint(timeout) {
    let data
    try {
      data = JSON.parse(await readFile(endpointFile, 'utf8'))
    } catch (error) {
      if (error.code === 'ENOENT') throw new Retry()
      throw new ShimError('Cannot read the Slidev Studio MCP endpoint.')
    }
    if (!data || data.protocol !== endpointProtocol || String(data.appVersion).split('.')[0] !== appMajor)
      throw new ShimError('Incompatible Slidev Studio MCP endpoint version.')
    const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/mcp$/.exec(data.url)
    if (
      !match ||
      Number(match[1]) > 65535 ||
      data.healthUrl !== `${data.url}/health` ||
      !/^[a-f0-9]{64}$/.test(data.token) ||
      typeof data.instanceId !== 'string' ||
      !Number.isSafeInteger(data.pid) ||
      data.pid <= 0
    )
      throw new ShimError('Invalid Slidev Studio MCP endpoint.')
    try {
      process.kill(data.pid, 0)
    } catch {
      throw new Retry()
    }
    try {
      const health = await send(data.healthUrl, 'GET', {}, undefined, Math.min(timeout, 1000))
      if (health.status === 200 && JSON.parse(health.json).instanceId === data.instanceId) return data
    } catch {
      // A health check cannot send the token or reach a tool.
    }
    throw new Retry()
  }

  async function forward(message, notification) {
    const retryUntil = Date.now() + 10_000
    const json = JSON.stringify(message)
    let backoff = 250
    while (true) {
      try {
        const remaining = retryUntil - Date.now()
        if (remaining <= 0) throw new Retry()
        const endpoint = await verifiedEndpoint(remaining)
        const headers = {
          Accept: 'application/json, text/event-stream',
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(json),
          Authorization: `Bearer ${endpoint.token}`
        }
        if (protocolVersion && message.method !== 'initialize') headers['Mcp-Protocol-Version'] = protocolVersion
        const response = await send(endpoint.url, 'POST', headers, { json, notification }, timeoutMs)
        if (response.status === 401) throw new Retry()
        if (notification) return
        const reply = JSON.parse(response.json)
        if (reply?.jsonrpc !== '2.0' || (!('result' in reply) && !('error' in reply)))
          throw new ShimError('Slidev Studio did not return a JSON-RPC response.')
        if (message.method === 'initialize' && reply.result) {
          const { protocolVersion: version, serverInfo } = reply.result
          if (!versions.has(version) || String(serverInfo?.version).split('.')[0] !== appMajor)
            throw new ShimError('Incompatible Slidev Studio MCP initialization.')
          protocolVersion = version
        }
        return reply.error && reply.id === null ? { ...reply, id: message.id } : reply
      } catch (error) {
        if (!(error instanceof Retry)) throw error
        const remaining = retryUntil - Date.now()
        if (remaining <= 0) throw new ShimError('Slidev Studio chưa chạy hoặc chưa bật MCP')
        await new Promise((resolve) => setTimeout(resolve, Math.min(remaining, backoff)))
        backoff = Math.min(4000, backoff * 2)
      }
    }
  }

  const emit = (message) => process.stdout.write(JSON.stringify(message) + '\n')
  const fail = (id, code, message) => emit({ jsonrpc: '2.0', id, error: { code, message } })
  async function handle(line) {
    let message
    try {
      message = JSON.parse(line)
    } catch {
      fail(null, -32700, 'Parse error')
      return
    }
    if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      fail(message?.id ?? null, -32600, 'Invalid request')
      return
    }
    const notification = !Object.hasOwn(message, 'id')
    try {
      const response = await forward(message, notification)
      if (!notification) emit(response)
    } catch (error) {
      const detail =
        error instanceof ShimError ? error.message : 'Slidev Studio connection failed; request was not retried.'
      if (notification) process.stderr.write(detail + '\n')
      else fail(message.id, -32000, detail)
    }
  }

  const pending = new Set()
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (!line.trim()) continue
    const job = handle(line).finally(() => pending.delete(job))
    pending.add(job)
  }
  await Promise.all(pending)
}

main().catch(() => {
  process.stderr.write('Slidev Studio MCP shim stopped unexpectedly.\n')
  process.exitCode = 1
})
