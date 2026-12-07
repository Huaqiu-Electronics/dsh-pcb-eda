/**
 * 封装的真实外接框。
 *
 * 0.2.6 的 `Footprint#bbox` 不能直接用：`Pad#bbox` 返回的已经是世界坐标（里面已经乘过
 * 封装的平移旋转矩阵），而 `Footprint#bbox` 组合时又对每个焊盘 bbox 乘了一次同一个矩阵，
 * 结果是「焊盘坐标被平移旋转了两遍」。实测一块 3.6×2.5 mm 的小封装会得到
 * x=-1.8 y=-1.2 w=96.4 h=70.3 这么一张盖住整块板的大网。
 *
 * 所以这里自己按焊盘求并集（焊盘 bbox 是对的），只有连焊盘都没有的封装
 * （定位孔、丝印 logo 之类）才退回 at 位置周围一个小方框。
 *
 * 两处用到：`EcadWorkspace.focusItem()` 设相机，`pcb-picking-fix` 修拾取表里的封装命中框。
 */

export interface Extent {
  x: number
  y: number
  w: number
  h: number
}

export function footprintExtent(fp: unknown): Extent | undefined {
  const footprint = fp as {
    at?: { position?: { x: number; y: number } }
    pads?: readonly { bbox?: Extent }[]
  }
  const at = footprint.at?.position

  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY

  for (const pad of footprint.pads ?? []) {
    const bbox = pad.bbox
    if (bbox === undefined) continue
    if (!Number.isFinite(bbox.x) || !Number.isFinite(bbox.y)) continue
    if (!Number.isFinite(bbox.w) || !Number.isFinite(bbox.h)) continue
    minX = Math.min(minX, bbox.x)
    minY = Math.min(minY, bbox.y)
    maxX = Math.max(maxX, bbox.x + bbox.w)
    maxY = Math.max(maxY, bbox.y + bbox.h)
  }

  if (!Number.isFinite(minX)) {
    if (at === undefined) return undefined
    return { x: at.x - 2, y: at.y - 2, w: 4, h: 4 }
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}
