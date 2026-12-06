import path from 'path'
import { canonicalPathAsync } from '../utils/path'

/**
 * Path guard for MCP tools (plan .claude/plans/mcp-server.md, section 4 [C1]).
 *
 * Deliberately stricter than `assertInsideAllowedRootAsync`: that guard lets reads reach
 * every registered project and the app config dir, where the MCP token lives. Here a
 * path may only name something inside ONE project, given relative to its root.
 */
export interface McpPathScope {
  /** Root of the project the tool call names (by projectId). */
  projectRoot: string
  /** Never reachable, even when inside the project: config dir, userData, ... */
  deniedRoots: string[]
}

// macOS (APFS default) and Windows file systems are case-insensitive, and the
// non-native realpath keeps the caller's casing, so compare case-insensitively there.
const caseInsensitive = process.platform === 'darwin' || process.platform === 'win32'
const fold = (value: string) => (caseInsensitive ? value.toLowerCase() : value)

function isWithin(root: string, target: string): boolean {
  const relative = path.relative(fold(root), fold(target))
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

function deniedSegment(relative: string): boolean {
  const segments = relative.split(/[\\/]+/).filter(Boolean)
  const base = (segments[segments.length - 1] || '').toLowerCase()
  return segments.some((segment) => segment.toLowerCase() === '.git') || base.startsWith('.env')
}

function deny(reason: string): never {
  throw new Error(`PATH_DENIED: ${reason}`)
}

/** Resolves `relative` inside the project, following symlinks, or throws PATH_DENIED. */
export async function resolveProjectPath(scope: McpPathScope, relative: string): Promise<string> {
  if (typeof relative !== 'string' || !relative.trim()) deny('đường dẫn trống')
  if (relative.includes('\0')) deny('đường dẫn chứa ký tự NUL')
  // Only project-relative paths: no POSIX/Windows absolute, drive-relative or UNC forms.
  if (/^[\\/]/.test(relative) || /^[a-zA-Z]:/.test(relative) || path.isAbsolute(relative))
    deny('chỉ chấp nhận đường dẫn tương đối với dự án')
  if (deniedSegment(relative)) deny('không được truy cập .git hoặc .env')

  const root = await canonicalPathAsync(scope.projectRoot)
  const target = await canonicalPathAsync(path.resolve(root, relative))
  if (fold(target) === fold(root) || !isWithin(root, target)) deny('đường dẫn nằm ngoài dự án')
  // Re-check segments after symlinks are resolved.
  if (deniedSegment(path.relative(root, target))) deny('không được truy cập .git hoặc .env')
  for (const denied of scope.deniedRoots) {
    if (isWithin(await canonicalPathAsync(denied), target)) deny('đường dẫn thuộc vùng bị chặn')
  }
  return target
}
