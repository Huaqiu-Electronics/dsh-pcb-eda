/**
 * 文档 → 工程候选路径的命名约定。
 *
 * 这个函数不碰文件系统：它只回答「如果工程和这份文档同名，它的路径长什么样」。
 * 工程是否真的存在由 Host 的 `/projects?project=` 回答，所以这里的用例只锁路径本身，
 * 不锁「有没有」。
 */
import { expect, it } from 'vitest'
import { siblingProject } from '../src/ecad/paths'

it('keeps the directory, the separator and the file name as given', () => {
  expect(siblingProject('E:\\kicad\\demos\\video\\video.kicad_sch')).toBe('E:\\kicad\\demos\\video\\video.kicad_pro')
  expect(siblingProject('/home/ws/lab/board.kicad_sch')).toBe('/home/ws/lab/board.kicad_pro')
})

it('claims boards the same way as schematics', () => {
  expect(siblingProject('/lab/main.kicad_pcb')).toBe('/lab/main.kicad_pro')
})

it('matches the suffix case-insensitively and writes the canonical one', () => {
  expect(siblingProject('/lab/main.KICAD_SCH')).toBe('/lab/main.kicad_pro')
  expect(siblingProject('/lab/main.KiCad_Pcb')).toBe('/lab/main.kicad_pro')
})

it('keeps the file name case and every other dot untouched', () => {
  // KiCad 的 demo 里就有这种名字：动手转小写会把工程找错
  expect(siblingProject('/lab/RK860-2_DCDC Module.kicad_sch')).toBe('/lab/RK860-2_DCDC Module.kicad_pro')
  expect(siblingProject('/lab/我的板.kicad_sch')).toBe('/lab/我的板.kicad_pro')
  // 只切最后一个后缀，`v1.2` 不能被当成扩展名
  expect(siblingProject('/lab/board.v1.2.kicad_sch')).toBe('/lab/board.v1.2.kicad_pro')
})

it('ignores surrounding whitespace', () => {
  expect(siblingProject('  /lab/main.kicad_sch\n')).toBe('/lab/main.kicad_pro')
})

it('refuses anything that is not a schematic or a board', () => {
  expect(siblingProject('/lab/main.txt')).toBeUndefined()
  expect(siblingProject('/lab/lib.kicad_sym')).toBeUndefined()
  expect(siblingProject('/lab/fp.kicad_mod')).toBeUndefined()
  // 工程不是它自己的「同名工程」：调用方拿到后不会再套一层
  expect(siblingProject('/lab/main.kicad_pro')).toBeUndefined()
})

it('refuses paths that name no file', () => {
  expect(siblingProject('')).toBeUndefined()
  expect(siblingProject('   ')).toBeUndefined()
  expect(siblingProject('/lab/')).toBeUndefined()
  expect(siblingProject('E:\\lab\\')).toBeUndefined()
  // 只有后缀、没有文件名
  expect(siblingProject('/lab/.kicad_sch')).toBeUndefined()
})
