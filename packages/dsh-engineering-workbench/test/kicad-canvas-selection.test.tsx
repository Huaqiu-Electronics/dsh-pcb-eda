// @vitest-environment jsdom
/**
 * 画布的选择接线。
 *
 * 新渲染器有两条选择通道：没注册 `selection` 时派发 `kicanvas:select`（0.2.x 的老路），
 * 注册之后由选择模型通过 `onCommit` 交回 `{kind, id, data}` 元数据。属性面板读的是
 * 运行时节点，所以这里锁的是：commit 里的 `sch-symbol` 要换成文档模型里的节点，
 * 空 commit 要变成 `null`，并且不能因为「空白点击反推」再补一次 null。
 */
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import * as rendererApi from '@huaqiu/ecad-renderer'
import { KicadCanvas } from '../src/ecad/KicadCanvas'

const renderer = { schematic: vi.fn() }

beforeEach(() => {
  // jsdom 没有 ResizeObserver，而画布用它等盒子有尺寸。
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
  renderer.schematic.mockReset()
  vi.spyOn(rendererApi, 'renderSchematic').mockImplementation(renderer.schematic)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

interface CommitOptions {
  selection: {
    onCommit(operation: { mode: string; items: readonly unknown[] }): void
  }
}

/** 画一次原理图，返回渲染器实际收到的选项。 */
async function mountCanvas(onSelect: (item: unknown) => void) {
  const symbol = { reference_for: () => 'U6' }
  const viewer = Object.assign(new EventTarget(), {
    document: { uuid: 'root', symbols: new Map([['sym-1', symbol]]) },
  })
  let options: CommitOptions | undefined
  renderer.schematic.mockImplementation(async (_data: unknown, next: CommitOptions) => {
    options = next
    return { viewer, dispose: () => {} }
  })
  render(<KicadCanvas kind="schematic" data={{ uuid: 'root' } as never} onSelect={onSelect} />)
  await waitFor(() => expect(options).toBeDefined())
  return { options: options as CommitOptions, symbol }
}

it('把选择模型的符号 commit 换成运行时节点', async () => {
  const onSelect = vi.fn()
  const { options, symbol } = await mountCanvas(onSelect)

  options.selection.onCommit({
    mode: 'replace',
    items: [{ kind: 'sch-symbol', id: 'sym-1', data: { uuid: 'sym-1' } }],
  })

  expect(onSelect).toHaveBeenLastCalledWith(symbol)
})

it('空 commit 清掉选中', async () => {
  const onSelect = vi.fn()
  const { options } = await mountCanvas(onSelect)

  options.selection.onCommit({ mode: 'replace', items: [] })

  expect(onSelect).toHaveBeenLastCalledWith(null)
})

it('符号已在模型里找不到时退回 commit 条目本身', async () => {
  const onSelect = vi.fn()
  const { options } = await mountCanvas(onSelect)
  const item = { kind: 'sch-symbol', id: 'gone', data: { uuid: 'gone' } }

  options.selection.onCommit({ mode: 'replace', items: [item] })

  expect(onSelect).toHaveBeenLastCalledWith(item)
})
