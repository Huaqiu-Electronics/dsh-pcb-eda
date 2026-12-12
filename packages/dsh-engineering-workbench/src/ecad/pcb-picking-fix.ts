/**
 * PCB 拾取表的两处修正 —— 针对 @huaqiu/ecad-renderer 0.2.6，**升级渲染器后整块删掉**。
 *
 * ## 背景
 *
 * 0.2.6 的板级拾取表在 `BoardBBoxVisitor` 里建，判定「这个节点该由哪个 visitXXX 处理」
 * 用的是老式分派：`this[`visit${node.constructor.name}`]`。它自己有两个坑：
 *
 * 1. **焊盘整类进不了拾取表。** dist 里 Pad 声明为 `var Pad = class _Pad {...}`，
 *    类表达式的内部名字让 `constructor.name` 变成 `_Pad`，于是 `this["visit_Pad"]`
 *    不存在，`visitPad` 永远不被调用，而分支失败不报错、只继续往下走 children，
 *    焊盘没有 children —— 全板焊盘静默消失。实测一块 633 个焊盘的板，
 *    depth 2（PAD）条目数为 0，点焊盘只会命中它下面的走线/过孔。
 *
 * 2. **封装命中框是错的。** `visitFootprint` 直接把 `footprint.bbox` 当命中框，
 *    而这个 getter 把已经转过一次的世界坐标又乘了一次封装矩阵，得到一张盖住
 *    大半块板的框。于是「点在哪儿都落在一堆封装里」，想点的那个反而命不中。
 *
 * ## 做法
 *
 * 渲染完成后动两下手脚，再喊 `load(同一个 document)` 把拾取表重建一遍：
 *
 * - 给 Pad 的构造函数改回名字 `Pad`（函数 `name` 是 configurable 的），
 *   `constructor.name` 一恢复，`visitPad` 就对上了；
 * - 把 `Footprint.prototype.bbox` 的 getter 换成按焊盘求并集的实现，
 *   返回值仍用渲染器自己的 BBox 类构造，`contains/grow/combine` 都还能用。
 *
 * `load()` 的实现是「先重建拾取表，再判断 src 是否同一个、同则早退」，
 * 所以这次调用只刷表：不重绘、不重新 fit、不动当前相机。
 *
 * 两块板上实测：改之前 `{VIA:444, LINE_SEGMENTS:1884, FOOTPRINT:112, ZONE:14}`，
 * 改之后 `{VIA:444, PAD:633, LINE_SEGMENTS:1884, FOOTPRINT:112, ZONE:14}`。
 */

import { t } from '../i18n'

import { footprintExtent, type Extent } from './footprint-extent'

interface BboxLike extends Extent {
  context?: unknown
}

type BboxCtor = new (x: number, y: number, w: number, h: number, context?: unknown) => BboxLike

interface PadLike {
  bbox?: Extent
  constructor: { name: string }
}

interface FootprintLike {
  pads?: readonly PadLike[]
  bbox?: BboxLike
}

interface BoardViewerLike {
  document?: { footprints?: unknown }
  load?: (src: unknown) => Promise<void> | void
}

/** 渲染器里 footprints 是 Immutable Map；这里两种形态都认 */
function toFootprints(list: unknown): FootprintLike[] {
  if (Array.isArray(list)) return list as FootprintLike[]
  const values = (list as { values?: () => Iterable<FootprintLike> } | undefined)?.values
  if (typeof values === 'function') return [...values.call(list)]
  return []
}

/** 把被 esbuild 改成 `_Pad` 的类名改回来；返回是否真的动了 */
function renamePadClass(footprints: readonly FootprintLike[]): boolean {
  for (const footprint of footprints) {
    const pad = footprint.pads?.[0]
    if (pad === undefined) continue
    const klass = pad.constructor
    if (klass === undefined || klass.name === 'Pad') return false
    try {
      Object.defineProperty(klass, 'name', { value: 'Pad', configurable: true })
      return true
    } catch {
      return false
    }
  }
  return false
}

/** 已经换过 bbox getter 的原型；同一页面里换第二次没有意义 */
const patchedPrototypes = new WeakSet<object>()

/** 换掉 Footprint.prototype.bbox；返回是否真的动了 */
function replaceFootprintBbox(footprints: readonly FootprintLike[]): boolean {
  const sample = footprints.find((footprint) => (footprint.pads?.length ?? 0) > 0) ?? footprints[0]
  if (sample === undefined) return false

  const prototype = Object.getPrototypeOf(sample) as object | null
  if (prototype === null || patchedPrototypes.has(prototype)) return false

  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'bbox')
  if (descriptor === undefined || typeof descriptor.get !== 'function') return false

  // 原 getter 吐出来的就是渲染器自己的 BBox 实例，借它的构造函数保住 contains/grow
  const sampleBbox = sample.bbox
  const BboxClass = sampleBbox?.constructor as BboxCtor | undefined
  if (typeof BboxClass !== 'function') return false

  const cache = new WeakMap<object, BboxLike>()

  Object.defineProperty(prototype, 'bbox', {
    configurable: true,
    enumerable: descriptor.enumerable,
    get(this: unknown): BboxLike {
      const cached = cache.get(this as object)
      if (cached !== undefined) return cached
      const extent = footprintExtent(this) ?? { x: 0, y: 0, w: 0, h: 0 }
      const bbox = new BboxClass(extent.x, extent.y, extent.w, extent.h, this)
      cache.set(this as object, bbox)
      return bbox
    },
  })
  patchedPrototypes.add(prototype)
  return true
}

/**
 * 修好 PCB 拾取表；返回是否执行过 patch（成功与否都不该影响渲染本身）。
 */
export async function installPcbPickingFixes(viewer: unknown): Promise<boolean> {
  const live = viewer as BoardViewerLike | null
  if (live === null || live === undefined) return false
  const document = live.document
  if (document === undefined || document === null) return false

  const footprints = toFootprints(document.footprints)
  if (footprints.length === 0) return false

  // 两个 patch 都要跑：只改名不修框，封装照样命中不到；只修框不改名，焊盘照样缺席
  const renamedPad = renamePadClass(footprints)
  const replacedBbox = replaceFootprintBbox(footprints)
  if (!renamedPad && !replacedBbox) return false

  // 重建拾取表：load 开头就跑 BoardBBoxVisitor，之后同 src 早退，不会重绘
  try {
    await live.load?.(document)
  } catch (cause) {
    console.warn(t('ecad.failedToRebuildThePcb'), cause)
  }
  return true
}
