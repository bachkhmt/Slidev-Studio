import { copyFile, mkdir } from 'node:fs/promises'

const target = new URL('../out/mcp/', import.meta.url)
await mkdir(target, { recursive: true })
await copyFile(new URL('./mcp-shim.mjs', import.meta.url), new URL('shim.cjs', target))
