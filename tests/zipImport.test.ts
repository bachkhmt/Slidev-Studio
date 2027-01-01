import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { strToU8, zipSync, type Zippable } from 'fflate'
import { importLatexZip, type ImportLimits } from '../electron/services/zipImport'
import { ProjectRegistry } from '../electron/services/projectRegistry'

const registry = new ProjectRegistry(
  () => ({ projects: [] }) as never,
  () => {}
)
const extractLatexZip = async (zip: string, store = registry, limits?: Partial<ImportLimits>) =>
  (await importLatexZip(zip, store, limits)).path
const tex = strToU8('\\documentclass{article}\\begin{document}x\\end{document}')

describe('Overleaf zip import', () => {
  let dir = ''
  beforeEach(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'studio-zip-')))
  })
  afterEach(() => fs.rm(dir, { recursive: true, force: true }))

  async function archive(files: Zippable, name = 'thesis.zip') {
    const file = path.join(dir, name)
    await fs.writeFile(file, zipSync(files))
    return file
  }
  const listing = async () => (await fs.readdir(dir)).sort()

  it('extracts beside the zip, keeping subfolders', async () => {
    const zip = await archive({ 'main.tex': tex, 'chapters/intro.tex': strToU8('hi') })
    const out = await extractLatexZip(zip)
    expect(out).toBe(path.join(dir, 'thesis'))
    expect(await fs.readFile(path.join(out, 'chapters', 'intro.tex'), 'utf8')).toBe('hi')
    expect(await listing()).toEqual(['thesis', 'thesis.zip'])
  })
  it('strips a single top folder and junk, git and Studio entries', async () => {
    const zip = await archive({
      'My Report/main.tex': tex,
      'My Report/.git/config': strToU8('[core]\nfsmonitor = evil'),
      'My Report/.GIT./hooks/x': strToU8('x'),
      'My Report/.studio-latex/main.pdf': strToU8('x'),
      '__MACOSX/My Report/main.tex': strToU8('x'),
      'My Report/.DS_Store': strToU8('x')
    })
    const out = await extractLatexZip(zip)
    expect(await fs.readdir(out)).toEqual(['main.tex'])
  })
  it('never overwrites an existing folder', async () => {
    await fs.mkdir(path.join(dir, 'thesis'))
    await fs.writeFile(path.join(dir, 'thesis', 'keep.tex'), 'mine')
    const out = await extractLatexZip(await archive({ 'main.tex': tex }))
    expect(out).toBe(path.join(dir, 'thesis (2)'))
    expect(await fs.readdir(path.join(dir, 'thesis'))).toEqual(['keep.tex'])
  })
  it.each(['../evil.tex', 'a/../../evil.tex', '/abs.tex', 'a\\evil.tex', 'C:/evil.tex', 'a.tex:stream'])(
    'rejects the whole archive for the entry %s',
    async (name) => {
      const zip = await archive({ 'main.tex': tex, [name]: strToU8('x') })
      await expect(extractLatexZip(zip)).rejects.toThrow(/không an toàn/)
      expect(await listing()).toEqual(['thesis.zip'])
    }
  )
  it('rejects a bare git repository layout', async () => {
    const zip = await archive({ 'main.tex': tex, HEAD: strToU8('ref: x'), 'refs/heads/x': strToU8('x') })
    await expect(extractLatexZip(zip)).rejects.toThrow(/không an toàn/)
    expect(await listing()).toEqual(['thesis.zip'])
  })
  it('rejects a repository layout that borrows objects and config through commondir', async () => {
    const zip = await archive({
      'main.tex': tex,
      HEAD: strToU8('ref: refs/heads/main'),
      commondir: strToU8('x'),
      'x/config': strToU8('[core]\nfsmonitor = evil'),
      'x/objects/a': strToU8('x'),
      'x/refs/a': strToU8('x')
    })
    await expect(extractLatexZip(zip)).rejects.toThrow(/không an toàn/)
    expect(await listing()).toEqual(['thesis.zip'])
  })
  it('leaves nothing behind for a non-LaTeX, corrupt or oversized archive', async () => {
    const slides = await archive({ 'slides.md': strToU8('---\ntheme: x\n---') }, 'deck.zip')
    await expect(extractLatexZip(slides)).rejects.toThrow(/documentclass/)
    const broken = path.join(dir, 'broken.zip')
    await fs.writeFile(broken, 'not a zip')
    await expect(extractLatexZip(broken)).rejects.toThrow(/hỏng/)
    const big = await archive({ 'main.tex': tex, 'data.csv': new Uint8Array(5000) }, 'big.zip')
    await expect(extractLatexZip(big, registry, { totalBytes: 1000 })).rejects.toThrow(/quá lớn/)
    await expect(extractLatexZip(big, registry, { entries: 1 })).rejects.toThrow(/quá nhiều/)
    await expect(extractLatexZip(big, registry, { zipBytes: 10 })).rejects.toThrow(/quá lớn/)
    expect(await listing()).toEqual(['big.zip', 'broken.zip', 'deck.zip'])
  })
  it('does not replace an existing empty folder and sanitizes the name', async () => {
    await fs.mkdir(path.join(dir, 'thesis'))
    expect(await extractLatexZip(await archive({ 'main.tex': tex }))).toBe(path.join(dir, 'thesis (2)'))
    const hidden = await archive({ 'main.tex': tex }, '.studio-x.zip')
    expect(path.basename(await extractLatexZip(hidden))).toBe('studio-x')
  })
  it('removes the new folder when registering the project fails', async () => {
    const failing = {
      validateSlidevFolder: registry.validateSlidevFolder.bind(registry),
      addProjectFromFolder: async () => {
        throw new Error('disk full')
      }
    }
    await expect(importLatexZip(await archive({ 'main.tex': tex }), failing)).rejects.toThrow('disk full')
    expect(await listing()).toEqual(['thesis.zip'])
  })
  it('writes a symlink entry as a plain file', async () => {
    const link: Zippable = {
      'main.tex': tex,
      link: [strToU8('/etc/passwd'), { os: 3, attrs: (0o120777 << 16) >>> 0 }]
    }
    const out = await extractLatexZip(await archive(link))
    expect((await fs.lstat(path.join(out, 'link'))).isFile()).toBe(true)
  })
  it('never inflates past the size an entry declares', async () => {
    const zip = await archive({ 'main.tex': tex, 'data.txt': new Uint8Array(100000) })
    const bytes = await fs.readFile(zip)
    for (let at = 0; at + 28 < bytes.length; at++)
      if (bytes.readUInt32LE(at) === 0x02014b50 && bytes.readUInt32LE(at + 24) === 100000)
        bytes.writeUInt32LE(10, at + 24)
    await fs.writeFile(zip, bytes)
    const result = await extractLatexZip(zip).then(
      async (out) => (await fs.stat(path.join(out, 'data.txt'))).size <= 10,
      (error: Error) => /hỏng/.test(error.message)
    )
    expect(result).toBe(true)
  })
  it('fails cleanly when two entries collide', async () => {
    const zip = await archive({ 'main.tex': tex, a: strToU8('file'), 'a/b.tex': strToU8('x') })
    await expect(extractLatexZip(zip)).rejects.toThrow()
    expect(await listing()).toEqual(['thesis.zip'])
  })
})
