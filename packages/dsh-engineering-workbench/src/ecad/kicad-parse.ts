/**
 * 把一份 KiCad 文本变成 proto。
 *
 * 这层存在的唯一理由，是绕开 `@huaqiu/kicad-sexpr-parser@0.1.3` 的一处开销
 * 放大。它的 `parse_expr` 在遇到没有登记处理器的节点时会这样写日志：
 *
 * ```js
 * log.warn(`no def for bare element ${element} at position ${n} in expression ${expr}`)
 * ```
 *
 * `expr` 是**当前正在解析的这一整棵表达式**，模板串在调用日志函数之前就已经
 * 拼好了——哪怕这个包的 logger 是空函数（它的 `log_fn` 确实是空的），字符串
 * 照样被完整构造出来。
 *
 * 小文件上这是白扔几个字符串；大板上它变成平方级：
 *
 * - `vme-wren.kicad_pcb`（71.5MB / 68.2MB 文本）里有 4,692 个未登记节点
 *   （`zone_layer_connections` 4,370、`embedded_files` 179、`generated` 89…），
 *   其中一批的父节点就是整个 `kicad_pcb`，等于把整块板序列化了上百次。
 * - 实测：直接 `parse` 需要 124–212 秒；把大数组的 `toString` 降级后 5.9 秒，
 *   产物完全一致（1508 封装 / 26,650 走线 / 4,374 过孔 / 128 敷铜）。
 *
 * 所以解析期间临时把 `Array.prototype.toString` 换成「大数组只报长度」的版本，
 * `finally` 还原。为什么不干脆改上游包或 vendor 一份：前者不归本仓库，后者
 * 是一份 100KB 的分叉；而这里改写的只是一个**本来就没人读**的诊断字符串。
 *
 * 覆盖面有边界，写清楚免得以后误判：
 * - 只影响 `String(array)` / 模板串里的数组。`JSON.stringify`、`join` 走的是
 *   自己的路径，不受影响。
 * - 阈值取 32：小块（`(at 1 2)` 这种）照常格式化，日志仍有可读性；大块才降级。
 * - 只在同步解析期间生效，解析之外任何代码看到的 `toString` 都是原生的。
 */

import { BoardParser, SchematicParser } from '@huaqiu/kicad-sexpr-parser'
import type { boardProto, schematicProto } from '@huaqiu/kicad-sexpr-parser'

/** 超过这个长度就不再逐项拼字符串，只报 `[Array(n)]` */
const VERBOSE_LIMIT = 32

/**
 * 解析期间静音「把整棵表达式塞进日志」这件事。
 *
 * 用 `defineProperty` 而不是直接赋值：`Array.prototype.toString` 在上游是
 * 可写的，但某些运行时把它设成不可枚举/带 getter，直接赋值可能静默失败。
 */
function quietDiagnostics<T>(run: () => T): T {
  const original = Array.prototype.toString
  const descriptor = Object.getOwnPropertyDescriptor(Array.prototype, 'toString')
  const cheap = function toString(this: unknown[]): string {
    return this.length > VERBOSE_LIMIT ? `[Array(${this.length})]` : original.call(this)
  }
  Object.defineProperty(Array.prototype, 'toString', {
    value: cheap,
    configurable: true,
    writable: true,
  })
  try {
    return run()
  } finally {
    // 还原成原描述符而不是 `= original`：如果它本来不可枚举，赋值会把它变成
    // 可枚举的，那是另一种全局污染。
    if (descriptor === undefined) {
      delete (Array.prototype as { toString?: unknown }).toString
    } else {
      Object.defineProperty(Array.prototype, 'toString', descriptor)
    }
  }
}

/**
 * 丢掉解析器根本不收的载荷分组。
 *
 * `embedded_files` 是 KiCad 8 把字体/图片 base64 塞进板文件的地方，
 * `boardProto` 里没有对应字段，解析出来直接被丢掉。它在这块板上占 15MB
 * （68.2 → 53.0MB），既然最终谁都不看，就别让它走一遍 tokenizer。
 *
 * 扫描是线性的、字符串感知的（引号内的括号不算层级），只按**组头名字**匹配，
 * 不做任何语义判断，所以不会碰到别的数据。
 */
function dropIgnoredGroups(text: string, heads: ReadonlySet<string>): string {
  const length = text.length
  const chunks: string[] = []
  let copied = 0
  for (let index = 0; index < length; index++) {
    if (text.charCodeAt(index) !== 0x28 /* ( */) continue

    let headStart = index + 1
    while (headStart < length && isSpace(text.charCodeAt(headStart))) headStart++
    let headEnd = headStart
    while (headEnd < length && !isDelimiter(text.charCodeAt(headEnd))) headEnd++
    const head = text.slice(headStart, headEnd)
    if (!heads.has(head)) {
      // 组头不是目标：跳到它后面继续找，别把这层当嵌套处理（外层也会被扫到）
      index = headEnd - 1
      continue
    }

    chunks.push(text.slice(copied, index))
    let depth = 0
    let inString = false
    let escaped = false
    let cursor = index
    for (; cursor < length; cursor++) {
      const code = text.charCodeAt(cursor)
      if (inString) {
        if (escaped) escaped = false
        else if (code === 0x5c /* \ */) escaped = true
        else if (code === 0x22 /* " */) inString = false
        continue
      }
      if (code === 0x22) inString = true
      else if (code === 0x28) depth++
      else if (code === 0x29 /* ) */ && --depth === 0) break
    }
    copied = cursor + 1
    index = cursor
  }
  if (copied === 0) return text
  chunks.push(text.slice(copied))
  return chunks.join('')
}

function isSpace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d
}

function isDelimiter(code: number): boolean {
  return isSpace(code) || code === 0x28 || code === 0x29 || code === 0x22
}

const BOARD_IGNORED_GROUPS: ReadonlySet<string> = new Set(['embedded_files'])

/** `.kicad_pcb` 文本 → proto */
export function parseBoardText(text: string): boardProto.I_KicadPCB {
  const trimmed = dropIgnoredGroups(text, BOARD_IGNORED_GROUPS)
  // KiCad 4 leaves numeric pad labels unquoted. The parser expects pad labels as strings.
  const normalized = trimmed.replace(/"(?:\\[\s\S]|[^"\\])*"|(\(pad\s+)([+-]?\d+(?:\.\d+)?)(?=\s+(?:smd|thru_hole|np_thru_hole|connect)\b)/g,
    (match: string, start?: string, number?: string) => start && number ? `${start}"${number}"` : match)
  return quietDiagnostics(() => new BoardParser().parse(normalized))
}

/** `.kicad_sch` 文本 → proto。原理图没有大载荷，只是同样要挡掉日志放大 */
export function parseSchematicText(text: string): schematicProto.I_KicadSch {
  return quietDiagnostics(() => new SchematicParser().parse(text))
}
