/**
 * 工程文件读取层。
 *
 * 取代 lite 的 `utils/file-loader.ts`：那边直接打 `/api/list` 与 `/api/file`，
 * 这里改走 Host 自己的路由（`transport.loadArtifactSource`），授权、session、
 * cwd 都由 Host 负责，前端不自己拼权限。
 *
 * 三条约束，都是从 lite 那边「整工程一次拉十几个文件」的实际形态来的：
 *
 * - **同一路径只发一次请求**。一次构建里被多处引用（根图 + 子图 + 工程清单）
 *   的文件很常见，重复拉取既慢又会被 Host 的读缓存打穿。
 * - **并发限流**。整工程几十个文件一口气打出去，Host 那边是同步解析，
 *   反而更慢。
 * - **单文件失败不炸整体**。一个子图缺失不该让整个工程打不开：
 *   调用方拿到 failures，决定提示哪一个。
 */

import { loadArtifactSource, messageOf } from '../../../../dsh-hardware-ui/src/client/transport'

/** 一次构建的授权上下文 */
export interface LoadScope {
  readonly session: string
  readonly cwd: string
  readonly signal?: AbortSignal
}

export interface LoadFailure {
  readonly path: string
  readonly message: string
}

interface LoadedText {
  readonly text: string
  readonly revision?: string
}

interface FailedLoad {
  readonly error: string
}

export type LoadResult = LoadedText | FailedLoad

/** 中止不是文件的问题，不该被记成一次读取失败 */
function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
}

export class FileSource {
  /** path → 请求；连失败结果也缓存，避免同一个坏文件被反复重试 */
  private readonly cache = new Map<string, Promise<LoadResult>>()

  constructor(private readonly scope: LoadScope) {}

  /** 读文本；失败抛出带 Host 原话的错误，方便直接显示 */
  async text(path: string): Promise<string> {
    const result = await this.result(path)
    if ('error' in result) throw new Error(result.error)
    return result.text
  }

  /** 读文本并附带 revision（外部改动后可用于判定失效） */
  result(path: string): Promise<LoadResult> {
    const hit = this.cache.get(path)
    if (hit !== undefined) return hit
    const task = this.read(path)
    this.cache.set(path, task)
    return task
  }

  private async read(path: string): Promise<LoadResult> {
    try {
      const source = await loadArtifactSource(path, {
        session: this.scope.session,
        cwd: this.scope.cwd,
        ...(this.scope.signal === undefined ? {} : { signal: this.scope.signal }),
      })
      // KiCad 自己不写 BOM，但编辑器会加，解析器不认
      const text = source.text.charCodeAt(0) === 0xfeff ? source.text.slice(1) : source.text
      return { text, ...(source.revision === undefined ? {} : { revision: source.revision }) }
    } catch (error) {
      if (isAbort(error)) {
        this.cache.delete(path)
        throw error
      }
      return { error: messageOf(error) }
    }
  }
}

/**
 * 固定并发跑完一组任务。
 *
 * 用游标而不是把数组切块：谁先做完谁拿下一个，避免慢文件卡住整批。
 * 单个任务抛错会中断整批——需要容错就在 `run` 里自己 catch。
 */
export async function runLimited<T>(
  concurrency: number,
  items: readonly T[],
  run: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return
  let cursor = 0
  const width = Math.max(1, Math.min(concurrency, items.length))
  await Promise.all(
    Array.from({ length: width }, async () => {
      for (;;) {
        const index = cursor++
        const item = items[index]
        if (item === undefined) return
        await run(item)
      }
    }),
  )
}
