// @vitest-environment jsdom
/**
 * The mesh body's two texts, and the one state that can be driven in jsdom.
 *
 * The status line is the deliverable §5.7 describes — "indicate unknown units
 * where relevant" — so what it says for each kind of file is worth asserting
 * directly rather than through a rendered canvas. The error text is §9's "useful,
 * non-technical errors", and the render below proves the body reports a model it
 * cannot draw *inside the document* instead of throwing into the MDI shell.
 *
 * There is no success-path render here on purpose: jsdom has no WebGL, so the
 * viewer refuses and the error state is the honest thing to observe. The drawing
 * itself is covered by the adapter and disposal tests in
 * `document-models.test.ts`, which exercise the same objects the viewer receives.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { ModelBody, modelFailureText, modelHintText, modelStatusText, type ModelBodyProps } from '../src/client/document/ModelBody.js'
import { DocumentRenderError } from '../src/client/document/mount.js'
import { DOCUMENT_COPY } from '../src/client/document/copy.js'
import type { ModelMetadata } from '../src/client/document/model/types.js'
import { FLAT_TRIANGLE, binaryStl } from './fixtures/models.js'

function metadata(overrides: Partial<ModelMetadata> = {}): ModelMetadata {
  return { units: 'unknown', unitSource: 'unknown', objectCount: 1, materials: 0, warnings: [], ...overrides }
}

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 })
  // jsdom has no `getContext` at all and reports every call as "Not implemented".
  // Answering `null` is what a browser without WebGL does, and it keeps that
  // report out of the log while leaving three's own failure path intact.
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    writable: true,
    value: () => null,
  })
})

describe('modelStatusText', () => {
  it('states an unknown unit as unknown, not as millimetres', () => {
    // STL carries no unit, so the line says exactly that (§5.7).
    const text = modelStatusText(metadata(), 'stl')
    expect(text).toContain('STL')
    expect(text).toContain(DOCUMENT_COPY.model.unitUnknown)
    expect(text).toContain(DOCUMENT_COPY.model.objects(1))
    // No materials, no warnings: no segments rather than zeros.
    expect(text).not.toContain(DOCUMENT_COPY.model.materials(0))
  })

  it('states a unit the file declared, with what it read', () => {
    const text = modelStatusText(metadata({ units: 'in', unitSource: 'declared', objectCount: 2, materials: 3, warnings: ['part.mtl'] }), '3mf')
    expect(text).toContain(DOCUMENT_COPY.model.unit('in'))
    expect(text).toContain(DOCUMENT_COPY.model.objects(2))
    expect(text).toContain(DOCUMENT_COPY.model.materials(3))
    expect(text).toContain(DOCUMENT_COPY.model.warnings(1))
  })

  it('keeps the tooltip for what does not fit: the title and the missing files', () => {
    expect(modelHintText(metadata())).toBeUndefined()
    expect(modelHintText(metadata({ title: 'Two parts' }))).toBe('Two parts')
    expect(modelHintText(metadata({ title: 'Two parts', warnings: ['a.mtl', 'b.png'] })))
      .toBe(`Two parts\n${DOCUMENT_COPY.model.missing('a.mtl、b.png')}`)
  })
})

describe('modelFailureText', () => {
  it('names the format for a file that is not a model', () => {
    expect(modelFailureText(new DocumentRenderError('parse', 'no faces'), 'OBJ'))
      .toBe(DOCUMENT_COPY.state.modelInvalid('OBJ'))
  })

  it('names the missing companion rather than saying "invalid file"', () => {
    expect(modelFailureText(new DocumentRenderError('missing-companion', 'triangle.bin'), 'glTF'))
      .toBe(DOCUMENT_COPY.state.modelMissing('glTF', 'triangle.bin'))
  })

  it('says what aborted, oversized and non-WebGL cases are', () => {
    expect(modelFailureText(new DocumentRenderError('aborted', 'render abandoned'))).toBe(DOCUMENT_COPY.state.aborted)
    expect(modelFailureText(new DocumentRenderError('toolarge', '999 bytes'))).toBe(DOCUMENT_COPY.state.tooLarge('64 MB'))
    expect(modelFailureText(new DocumentRenderError('render', 'webgl unavailable: no context'))).toBe(DOCUMENT_COPY.state.noWebgl)
  })

  it('passes an unmodelled failure through instead of flattening it', () => {
    expect(modelFailureText(new Error('out of memory'))).toBe(DOCUMENT_COPY.state.renderFailed('out of memory'))
  })
})

describe('ModelBody', () => {
  it('reports an undrawable model inside the document, not by throwing', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const controller = new AbortController()
    const props: ModelBodyProps = {
      sessionId: 'session-1',
      resourceAddress: 'dsh-resource://file/session/session-1/models/two.stl',
      content: { kind: 'bytes', data: binaryStl([FLAT_TRIANGLE]) as Uint8Array<ArrayBuffer> },
      wrap: false,
      scrollportRef: () => {},
      addResource: () => {},
      setResources: () => {},
      useTabInfo: () => ({ tab: { id: 'tab-1', signal: controller.signal } }),
    }

    await act(async () => { root.render(createElement(ModelBody, props)) })
    // The load runs on a microtask chain and the mount has to reach the renderer,
    // which jsdom cannot create; a few turns of the loop are enough.
    for (let turn = 0; turn < 20; turn += 1) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
      if (host.querySelector('[data-model-error]') !== null) break
    }

    const alert = host.querySelector('[data-model-error]')
    expect(alert).not.toBeNull()
    expect(alert?.getAttribute('role')).toBe('alert')
    // The reason is the browser's, in the product's words — not a stack trace.
    expect(alert?.textContent).toContain(DOCUMENT_COPY.state.noWebgl)
    await act(async () => { root.unmount() })
  })
})
