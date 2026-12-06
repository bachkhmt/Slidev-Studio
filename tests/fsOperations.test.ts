import { describe, expect, it } from 'vitest'
import path from 'path'
import { validateFsOperation } from '../electron/utils/fsOperation'
const root = path.resolve('test-project')
describe('file mutation policy', () => {
  it.each(['../outside.md', '.git/config', 'node_modules/a', 'CON.md', 'bad?.md', 'trailing.', ' space.md'])(
    'rejects unsafe target %s',
    (file) => {
      expect(() => validateFsOperation('create', root, path.resolve(root, file))).toThrow()
    }
  )
  it('rejects project roots, symlinks, occupied targets and removing an entry ancestor', () => {
    expect(() => validateFsOperation('trash', root, root)).toThrow()
    expect(() => validateFsOperation('trash', root, path.join(root, 'link'), undefined, { symlink: true })).toThrow()
    expect(() =>
      validateFsOperation('rename', root, path.join(root, 'a.md'), path.join(root, 'b.md'), { exists: true })
    ).toThrow()
    expect(() =>
      validateFsOperation('trash', root, path.join(root, 'pages'), undefined, {
        entryFiles: [path.join('pages', 'slides.md')]
      })
    ).toThrow(/entry/)
    expect(() =>
      validateFsOperation('trash', root, path.join(root, 'slides.md'), undefined, { entryFiles: ['slides.md'] })
    ).toThrow(/entry/)
    expect(() => validateFsOperation('create', root, path.join(root, 'new.md'))).not.toThrow()
  })
})
