/**
 * 路径小工具。
 *
 * 插件的 client 跑在浏览器里，拿不到 `node:path`；这里只实现工程浏览真正需要的那几个函数。
 * 同时接受 `\` 和 `/`：Host 在 Windows 上给的是反斜杠，KiCad 文件里写的可能是斜杠，
 * 而 sheetfile 引用还可能带 `./` 或 `../`。
 */

/** 是否带盘符、UNC 前缀或 POSIX 根 */
export function isAbsolutePath(p: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\') || p.startsWith('/')
}

/** 这条路径惯用的分隔符：出现过反斜杠就按 Windows 处理 */
export function separatorOf(p: string): '\\' | '/' {
  return p.includes('\\') ? '\\' : '/'
}

/** 去掉末尾分隔符；全是分隔符时原样返回（`/` 不能变成空串） */
function trimTrailing(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, '')
  return trimmed === '' ? p : trimmed
}

/** 最后一段文件名（含扩展名） */
export function basename(p: string): string {
  const t = trimTrailing(p)
  const i = Math.max(t.lastIndexOf('\\'), t.lastIndexOf('/'))
  return i >= 0 ? t.slice(i + 1) : t
}

/** 所在目录；`C:\a.kicad_sch` → `C:\`，`/a/b.kicad_sch` → `/a` */
export function dirname(p: string): string {
  const t = trimTrailing(p)
  const i = Math.max(t.lastIndexOf('\\'), t.lastIndexOf('/'))
  if (i < 0) return ''
  const head = t.slice(0, i)
  // 只剩盘符时补回分隔符，否则 `C:\a` 的目录会变成 `C:`
  return /^[a-zA-Z]:$/.test(head) || head === '' ? `${head}${separatorOf(p)}` : head
}

/**
 * 把相对路径拼到基准目录上，并按字符段吃掉 `.` / `..`。
 *
 * 只做字符串规整，不做越界判断——能读到哪儿由 Host 的授权决定，
 * 前端自己判边界只会跟 Host 打架。
 */
export function resolvePath(base: string, relative: string): string {
  const sep = separatorOf(base)
  const drive = /^([a-zA-Z]:)/.exec(base)?.[1] ?? ''
  const rooted = drive === '' && base.startsWith('/') ? '/' : ''
  const tail = drive === '' ? base.replace(/^\/+/, '') : base.slice(2)
  const segments = `${tail}${sep}${relative}`.split(/[\\/]+/)
  const out: string[] = []
  for (const segment of segments) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      out.pop()
      continue
    }
    out.push(segment)
  }
  const body = out.join(sep)
  if (drive !== '') return `${drive}${sep}${body}`
  return `${rooted}${body}`
}

/**
 * 比较用的规范形式：统一斜杠，Windows 盘符路径转小写。
 *
 * 只用于「这是不是同一个文件」的判断，显示时仍用原始路径，
 * 因为用户认的是他磁盘上的真实大小写。
 */
export function canonicalPath(p: string): string {
  const slashed = p.replace(/\\/g, '/').replace(/\/{2,}/g, '/')
  return /^[a-zA-Z]:\//.test(slashed) ? slashed.toLowerCase() : slashed
}

/** 扩展名，小写，含点；`.kicad_sch` → `.kicad_sch`，`Makefile` → 空 */
export function extensionOf(p: string): string {
  const name = basename(p)
  const i = name.lastIndexOf('.')
  return i <= 0 ? '' : name.slice(i).toLowerCase()
}

/** 能对应一个工程的 KiCad 文档后缀 */
const PROJECT_DOCUMENTS = new Set(['.kicad_sch', '.kicad_pcb'])

/**
 * 这份 KiCad 文档同目录、同名的 `.kicad_pro`。
 *
 * 只认命名约定（`video.kicad_sch` → `video.kicad_pro`）：这里不碰文件系统，
 * 工程是否存在由 Host 的 `/projects?project=` 回答，前端不自己猜目录里有什么。
 *
 * 「同名」指去掉后缀后的文件名相同，大小写按 KiCad 自己的写法保留；
 * 返回的是候选路径，不是「存在」的断言。
 * @param p - 文档绝对路径；分隔符与盘符原样保留。
 * @returns 候选工程路径；不是 `.kicad_sch`/`.kicad_pcb`，或只有后缀、没有文件名时返回 undefined。
 */
export function siblingProject(p: string): string | undefined {
  const path = p.trim()
  // 目录不是文档：`a.kicad_sch/` 的 basename 一样匹配，去掉后缀会得到错的路径
  if (path === '' || /[\\/]$/.test(path)) return undefined
  const extension = extensionOf(path)
  if (!PROJECT_DOCUMENTS.has(extension)) return undefined
  return `${path.slice(0, path.length - extension.length)}.kicad_pro`
}
