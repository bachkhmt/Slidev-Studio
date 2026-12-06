import path from 'path'
export function validateFsOperation(
  op: 'create' | 'rename' | 'trash',
  root: string,
  source: string,
  target?: string,
  options: { symlink?: boolean; exists?: boolean; entryFiles?: string[] } = {}
): void {
  for (const file of [source, target].filter(Boolean) as string[]) {
    const relative = path.relative(root, file)
    if (
      !relative ||
      relative === '..' ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative) ||
      relative.split(path.sep).some((part) => ['.git', 'node_modules', '.slidev'].includes(part))
    )
      throw new Error('Không được thay đổi thư mục gốc, tệp nội bộ hoặc đường dẫn ngoài dự án')
    const name = path.basename(file)
    if (
      !name ||
      name.length > 200 ||
      /^[\s]|[\\/:*?"<>|\u0000-\u001f]/.test(name) ||
      ['.', '..'].includes(name) ||
      /[.\s]$/.test(name) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)
    )
      throw new Error('Tên tệp không hợp lệ')
  }
  if (options.symlink) throw new Error('Không được thay đổi tệp qua liên kết tượng trưng')
  if (options.exists && op !== 'trash') throw new Error('Tên mới đã tồn tại')
  if (
    op === 'trash' &&
    options.entryFiles?.some((entry) => {
      const relative = path.relative(root, source)
      return entry === relative || entry.startsWith(`${relative}${path.sep}`)
    })
  )
    throw new Error('Không được xoá entry file của dự án')
}
