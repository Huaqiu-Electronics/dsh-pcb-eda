import type { SectionState } from './section.js'
import type { ShadingMode } from './shading.js'

/** Standard viewpoints shared by the toolbar, the keyboard and the orientation gizmo. */
export type ViewPreset = 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso' | 'iso-back'

/** Snapshot of the viewport's display state. */
export interface ViewerState {
  shading: ShadingMode
  section: SectionState
  gridVisible: boolean
  axesVisible: boolean
  shadowsVisible: boolean
  gizmoVisible: boolean
  view: ViewPreset | null
}