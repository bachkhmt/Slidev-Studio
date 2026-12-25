// Compiles the report templates with the app's code and compares them with the original PDFs.
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const output = path.join(root, '.cache/template-check')
const run = path.join(output, 'run')
const bundle = path.join(output, 'bundle')
const runtime = path.join(root, '.cache/report-runtime')
// These folders only ever hold this script's own output.
for (const folder of [run, bundle, path.join(output, 'images')]) await fs.rm(folder, { recursive: true, force: true })
await fs.mkdir(run, { recursive: true })

await build({
  absWorkingDir: root,
  entryPoints: ['scripts/template-check/generate.ts', 'scripts/template-check/check.ts'],
  outdir: bundle,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  logLevel: 'error'
})

const environment = {
  ...process.env,
  NODE_ENV: 'test',
  TEMPLATE_CHECK_RUN: run,
  SLIDEV_STUDIO_TEST_DATA_DIR: path.join(run, 'data'),
  SLIDEV_STUDIO_TEST_TECTONIC:
    process.env.SLIDEV_STUDIO_TEST_TECTONIC ||
    path.join(runtime, process.platform === 'win32' ? 'tectonic.exe' : 'tectonic'),
  SLIDEV_STUDIO_TEST_TEX_CACHE: process.env.SLIDEV_STUDIO_TEST_TEX_CACHE || path.join(runtime, 'tex-cache')
}
delete environment.SLIDEV_STUDIO_CONFIG_DIR
delete environment.ELECTRON_RUN_AS_NODE
const electron = createRequire(import.meta.url)('electron')
const code = await new Promise((resolve, reject) => {
  const child = spawn(electron, [`--user-data-dir=${path.join(run, 'electron')}`, path.join(bundle, 'generate.mjs')], {
    cwd: root,
    env: environment,
    stdio: ['ignore', 'inherit', 'inherit'],
    timeout: 300000,
    killSignal: 'SIGKILL'
  })
  child.once('error', reject)
  child.once('exit', (exitCode) => resolve(exitCode))
})
if (code !== 0) {
  console.error('Không tạo xong PDF của các mẫu (lỗi hoặc quá 5 phút).')
  process.exit(1)
}
const { main } = await import(pathToFileURL(path.join(bundle, 'check.mjs')).href)
process.exitCode = (await main(run, path.join(root, 'tests/fixtures/report-references'))) ? 0 : 1
