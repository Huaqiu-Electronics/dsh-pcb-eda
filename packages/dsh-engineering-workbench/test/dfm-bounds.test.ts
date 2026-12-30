// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { measureDfmBounds } from '../src/dfm-bounds'

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect
}

function styleOf(overrides: Partial<CSSStyleDeclaration>): CSSStyleDeclaration {
  return {
    transform: 'none',
    translate: 'none',
    visibility: 'visible',
    display: 'block',
    ...overrides,
  } as CSSStyleDeclaration
}

function fixture() {
  const host = document.createElement('div')
  const area = document.createElement('div')
  host.appendChild(area)
  document.body.appendChild(host)
  return { host, area }
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('measureDfmBounds', () => {
  it('subtracts the right sidebar slide transform so the resting rectangle is reported', () => {
    const { host, area } = fixture()
    vi.spyOn(area, 'getBoundingClientRect').mockReturnValue(rect(1406, 40, 1173, 800))
    vi.spyOn(window, 'getComputedStyle').mockImplementation(el =>
      styleOf(el === host ? { transform: 'matrix(1, 0, 0, 1, 1173, 0)' } : {}))

    expect(measureDfmBounds(area)).toEqual({ x: 233, y: 40, width: 1173, height: 800, devicePixelRatio: 1 })
  })

  it('handles matrix3d and the individual translate property across ancestors', () => {
    const outer = document.createElement('div')
    const inner = document.createElement('div')
    const area = document.createElement('div')
    outer.appendChild(inner)
    inner.appendChild(area)
    document.body.appendChild(outer)
    vi.spyOn(area, 'getBoundingClientRect').mockReturnValue(rect(1306, 90, 600, 500))
    vi.spyOn(window, 'getComputedStyle').mockImplementation(el => {
      if (el === outer) return styleOf({ transform: 'matrix3d(1,0,0,0, 0,1,0,0, 0,0,1,0, 1000,10,0,1)' })
      if (el === inner) return styleOf({ translate: '73px 0px' })
      return styleOf({})
    })

    expect(measureDfmBounds(area)).toEqual({ x: 233, y: 80, width: 600, height: 500, devicePixelRatio: 1 })
  })

  it('returns undefined while an ancestor is hidden or the area has no size', () => {
    const { host, area } = fixture()
    vi.spyOn(area, 'getBoundingClientRect').mockReturnValue(rect(1406, 40, 1173, 800))
    vi.spyOn(window, 'getComputedStyle').mockImplementation(el =>
      styleOf(el === host ? { visibility: 'hidden', transform: 'matrix(1, 0, 0, 1, 1173, 0)' } : {}))
    expect(measureDfmBounds(area)).toBeUndefined()

    vi.spyOn(window, 'getComputedStyle').mockImplementation(() => styleOf({}))
    vi.spyOn(area, 'getBoundingClientRect').mockReturnValue(rect(233, 40, 0, 800))
    expect(measureDfmBounds(area)).toBeUndefined()
  })
})
