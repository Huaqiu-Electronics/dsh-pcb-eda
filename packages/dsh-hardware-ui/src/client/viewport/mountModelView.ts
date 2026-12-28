/**
 * Enhanced model-view entry point.
 *
 * Wraps the shared `document/model/viewer.ts` renderer/lifecycle (left almost
 * unchanged) and attaches the Embedr-style viewport chrome through its optional
 * `enhance` hook. Callers that want the chrome import this module; importing
 * `document/model/viewer.ts` directly keeps the original bare view.
 */
import type { Object3D } from 'three'
import {
  mountModelView as mountBaseModelView,
  type MountedModelView,
} from '../document/model/viewer.js'
import { attachViewportChrome, type ChromeOptions } from './attachChrome.js'

export type { MountedModelView }

export interface ModelViewRequest extends ChromeOptions {
  /** The model built by a format adapter. */
  readonly object: Object3D
  /** Element the canvas and the floating UI are appended to; must have a measurable box. */
  readonly container: HTMLElement
  /**
   * Release the model's own geometries, materials and textures. Called exactly
   * once, on dispose or when the view cannot be created.
   */
  readonly disposeModel: () => void
  /** `dataset` key that marks this canvas (`stepCanvas`, `modelCanvas`, `glbCanvas`). */
  readonly canvasAttribute: string
}

export function mountModelView(request: ModelViewRequest): MountedModelView {
  const { object, container, disposeModel, canvasAttribute, ...chromeOptions } = request
  return mountBaseModelView({
    object,
    container,
    disposeModel,
    canvasAttribute,
    worldUp: 'z',
    enhance: (context) => attachViewportChrome(context, chromeOptions),
  })
}