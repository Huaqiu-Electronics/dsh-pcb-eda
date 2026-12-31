/**
 * Localized copy for the 3D viewport chrome.
 *
 * Reads go through the shared Hardware Engineering facade (`../copy.ts`), so
 * the toolbar follows DSH's active locale without owning a second dictionary
 * or a second locale binding. `attachChrome` refreshes the DOM when DSH's
 * locale snapshot changes, keeping any open 3D view in sync.
 *
 * @module @huaqiu/dsh-hardware-ui/client/viewport/copy
 */

import { translateCopy } from '../copy.js'
import type { SectionAxis } from './section.js'
import type { ShadingMode } from './shading.js'
import type { ViewPreset } from './types.js'

export const VIEWPORT_COPY = {
  get hint():string { return translateCopy('viewport.hint') },
  get light():string { return translateCopy('viewport.light') },
  get order():string { return translateCopy('viewport.order') },
  get materials():Record<string,string> {
    return {
      steel:translateCopy('viewport.steel'), aluminum:translateCopy('viewport.aluminum'),
      resin:translateCopy('viewport.resin'), nylon:translateCopy('viewport.nylon'),
      green:translateCopy('viewport.green'), blue:translateCopy('viewport.blue'),
      black:translateCopy('viewport.black'), copper:translateCopy('viewport.copper'),
    }
  },
  get toolbar(): string { return translateCopy('viewport.toolbar') },
  get fit(): string { return translateCopy('viewport.fit') },
  get fitTitle(): string { return translateCopy('viewport.fitTitle') },

  get shading(): string { return translateCopy('viewport.shading') },
  get shadingTitle(): string { return translateCopy('viewport.shadingTitle') },
  shadingMode(mode: ShadingMode): string {
    switch (mode) {
      case 'render': return translateCopy('viewport.shadingMaterials')
      case 'solid': return translateCopy('viewport.shadingSolid')
      case 'glass': return translateCopy('viewport.shadingGlass')
      case 'wireframe': return translateCopy('viewport.shadingWireframe')
      case 'outline': return translateCopy('viewport.shadingOutline')
    }
  },

  get section(): string { return translateCopy('viewport.section') },
  get sectionTitle(): string { return translateCopy('viewport.sectionTitle') },
  sectionCut(axis: SectionAxis): string {
    return translateCopy('viewport.sectionCut', { axis: axis.toUpperCase() })
  },
  sectionItem(value: SectionAxis | 'none'): string {
    switch (value) {
      case 'none': return translateCopy('viewport.sectionNone')
      case 'x': return translateCopy('viewport.sectionAxisX')
      case 'y': return translateCopy('viewport.sectionAxisY')
      case 'z': return translateCopy('viewport.sectionAxisZ')
    }
  },
  get sectionPosition(): string { return translateCopy('viewport.sectionPosition') },
  get sectionFlip(): string { return translateCopy('viewport.sectionFlip') },
  get sectionFlipTitle(): string { return translateCopy('viewport.sectionFlipTitle') },
  get sectionReset(): string { return translateCopy('viewport.sectionReset') },
  get sectionResetTitle(): string { return translateCopy('viewport.sectionResetTitle') },

  get views(): string { return translateCopy('viewport.views') },
  viewLabel(preset: ViewPreset): string {
    switch (preset) {
      case 'iso': return translateCopy('viewport.viewIso')
      case 'front': return translateCopy('viewport.viewFront')
      case 'top': return translateCopy('viewport.viewTop')
      case 'right': return translateCopy('viewport.viewRight')
      default: return preset
    }
  },
  viewTitle(preset: ViewPreset): string {
    switch (preset) {
      case 'iso': return translateCopy('viewport.viewIsoTitle')
      case 'front': return translateCopy('viewport.viewFrontTitle')
      case 'top': return translateCopy('viewport.viewTopTitle')
      case 'right': return translateCopy('viewport.viewRightTitle')
      default: return VIEWPORT_COPY.viewLabel(preset)
    }
  },

  get toggleGrid(): string { return translateCopy('viewport.toggleGrid') },
  get gridTitle(): string { return translateCopy('viewport.gridTitle') },
  get settings(): string { return translateCopy('viewport.settings') },
  get settingsTitle(): string { return translateCopy('viewport.settingsTitle') },
  get settingsView(): string { return translateCopy('viewport.settingsView') },
  get settingGrid(): string { return translateCopy('viewport.settingGrid') },
  get settingAxes(): string { return translateCopy('viewport.settingAxes') },
  get settingShadows(): string { return translateCopy('viewport.settingShadows') },
  get shortcuts(): string { return translateCopy('viewport.shortcuts') },

  get gizmo(): string { return translateCopy('viewport.gizmo') },
  get gizmoTitle(): string { return translateCopy('viewport.gizmoTitle') },
}