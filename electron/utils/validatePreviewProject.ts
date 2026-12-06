import path from 'node:path'

export function validatePreviewProject(entryFile: string): void {
  if (
    typeof entryFile !== 'string' ||
    !/^[^\\/]+\.md$/i.test(entryFile) ||
    entryFile.includes('..') ||
    entryFile.startsWith('-') ||
    entryFile.includes('\0') ||
    path.isAbsolute(entryFile)
  ) {
    throw new Error('File trình chiếu không hợp lệ')
  }
}
