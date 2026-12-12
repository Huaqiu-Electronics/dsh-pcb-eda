/**
 * Path comparison for project identity.
 *
 * The stored project path is canonical (discovery produced it), so comparing
 * two of them needs the platform's own rules and nothing else: separators,
 * `.`/`..`, redundant and trailing separators, and Windows' case-insensitive
 * semantics. `files.ts` already compares navigation paths with the same
 * normal form; this module is the one copy both sides use, so a project cannot
 * match in the panel and miss in the Host.
 *
 * Deliberately not a filesystem call: the path being compared is usually the
 * *remembered* one, which may no longer exist, and `realpath` on a missing path
 * would answer a different question. Discovery already canonicalized whatever
 * it returned, so string comparison against that canon is the honest test.
 *
 * @module
 */

/** Windows-style path: a drive letter with a slash, or a UNC prefix. */
const WINDOWS_PATH = /^(?:[a-z]:[/\\]|\/\/)/i

/**
 * Compare-ready form of one path.
 *
 * Backslashes become slashes, `.` segments drop, `..` segments cancel, repeated
 * and trailing separators collapse, and a Windows path is lowercased. The form
 * is only for comparison and for slicing a relative path out of an absolute
 * one — never for display or for a filesystem call.
 */
export function normalizePath(value: string): string {
  const raw = value.trim().replaceAll('\\', '/')
  if (raw === '') return ''
  const windows = WINDOWS_PATH.test(raw)
  const drive = /^[a-z]:/i.exec(raw)?.[0] ?? ''
  const body = drive === '' ? raw : raw.slice(2)
  const absolute = body.startsWith('/')
  const segments: string[] = []
  for (const segment of body.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (segments.length > 0) segments.pop()
      // A relative path that escapes its own start keeps the segment: it is a
      // different path from an absolute one, and dropping it would alias them.
      else if (!absolute && drive === '') segments.push('..')
      continue
    }
    segments.push(segment)
  }
  const lead = drive === '' ? (absolute ? '/' : '') : `${drive}/`
  const joined = lead + segments.join('/')
  return windows ? joined.toLowerCase() : joined
}

/** Whether two paths name the same location under this platform's rules. */
export function samePath(left: string | undefined, right: string | undefined): boolean {
  if (left === undefined || right === undefined) return false
  const a = normalizePath(left)
  return a !== '' && a === normalizePath(right)
}

/**
 * The path of `target` relative to `root`, when it is inside it.
 *
 * Used to record a recovery aid beside the absolute path. Returns `undefined`
 * when the target is the root itself or outside it, and for a sibling whose
 * name merely starts with the root's (`/work/a` is not inside `/work/ab`).
 */
export function relativeTo(root: string, target: string): string | undefined {
  const base = normalizePath(root)
  const full = normalizePath(target)
  if (base === '' || full === '') return undefined
  const prefix = base.endsWith('/') ? base : `${base}/`
  if (!full.startsWith(prefix)) return undefined
  const relative = full.slice(prefix.length)
  return relative === '' || relative.startsWith('../') ? undefined : relative
}

/**
 * Resolve a stored relative path against a (possibly new) root.
 *
 * Returns `undefined` for anything that would escape the root: a recovery aid
 * that points outside the workspace is not a recovery, it is a different
 * project, and silently adopting it would contradict §5.2.
 */
export function resolveInside(root: string, relative: string): string | undefined {
  const cleaned = relative.trim().replaceAll('\\', '/')
  if (cleaned === '' || cleaned.startsWith('/') || /^[a-z]:/i.test(cleaned)) return undefined
  if (cleaned.split('/').includes('..')) return undefined
  const base = root.trim().replaceAll('\\', '/').replace(/\/+$/u, '')
  if (base === '') return undefined
  return `${base}/${cleaned}`
}

/** The final segment of a path, for a display name whose project is gone. */
export function basenameOf(value: string): string {
  const normalized = value.trim().replaceAll('\\', '/').replace(/\/+$/u, '')
  const name = normalized.split('/').at(-1) ?? normalized
  return name.replace(/\.kicad_pro$/iu, '') || name
}
