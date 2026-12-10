// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { mountPcbLayerSelector } from '../src/client/pcb-layer-selector.js'

afterEach(() => {
  document.body.replaceChildren()
})

it('changes the rendered layer visibility while preserving the camera', () => {
  const container = document.createElement('div')
  document.body.append(container)
  const camera = { center: { x: 12, y: 34 }, zoom: 5, rotation: 0 }
  let view = {
    ...camera,
    layers: new Map([
      ['F.Cu', true], ['In1.Cu', true], ['B.Cu', true],
      ['F.Silkscreen', true], ['B.Silkscreen', true], ['Edge.Cuts', true],
    ]),
  }
  const remove = mountPcbLayerSelector(container, {
    routing: {
      setSnapshot() {},
      captureView: () => view,
      restoreView: (next: typeof view) => { view = next },
    },
  }, [{ ordinal: 2, canonical_name: 'In1.Cu', user_name: 'GND', type: 'power' }])
  const buttons = Array.from(container.querySelectorAll('button'))
  buttons.find(button => button.textContent === '底面')?.click()
  expect([...view.layers]).toEqual([
    ['F.Cu', false], ['In1.Cu', false], ['B.Cu', true],
    ['F.Silkscreen', false], ['B.Silkscreen', true], ['Edge.Cuts', true],
  ])
  expect(view).toMatchObject(camera)

  const ground = Array.from(container.querySelectorAll('label'))
    .find(label => label.textContent === 'GND（In1.Cu）')
  ground?.querySelector('input')?.click()
  expect(view.layers.get('In1.Cu')).toBe(true)
  buttons.find(button => button.textContent === '顶面')?.click()
  expect([...view.layers.values()]).toEqual([true, false, false, true, false, true])
  buttons.find(button => button.textContent === '全部')?.click()
  expect([...view.layers.values()]).toEqual([true, true, true, true, true, true])
  remove?.()
  expect(container.querySelector('[data-pcb-layer-selector]')).toBeNull()
})
