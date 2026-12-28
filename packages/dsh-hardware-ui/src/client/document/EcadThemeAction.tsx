/**
 * Document-header action for switching the ECAD canvas palette.
 *
 * Registered on `sidebar.right.tab.document.actions` by the engineering
 * workbench, so it sits next to "用 KiCad 打开" on KiCad document tabs. DSH's
 * own theme setting drives the whole shell; this button gives an explicit
 * light/dark canvas choice without forcing the rest of DSH to change, and the
 * choice survives reloads via `localStorage` until "跟随宿主" clears it.
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/EcadThemeAction
 */
import { createElement, type CSSProperties, type ReactNode } from 'react'
import { COPY } from '../copy.js'
import { buttonStyle, R } from '../theme.js'
import {
  setEcadThemeOverride,
  useEcadThemeMode,
  useEcadThemeOverride,
  type EcadThemeMode,
} from '../theme-mode.js'

/** KiCad document suffixes whose preview uses `@huaqiu/ecad-renderer`. */
const ECAD_EXTENSIONS = new Set([
  '.kicad_sch',
  '.kicad_pcb',
  '.kicad_pro',
  '.kicad_sym',
  '.kicad_mod',
])

const BUTTON: CSSProperties = {
  ...buttonStyle('quiet', { padding: '2px 8px', fontSize: 11, borderRadius: R.pill }),
  whiteSpace: 'nowrap',
}

/** Lower-case extension including the dot, or `''` for a name with none. */
function extensionOf(path: string | undefined): string {
  if (path === undefined) return ''
  const name = path.slice(path.lastIndexOf('/') + 1).slice(path.lastIndexOf('\\') + 1)
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? '' : name.slice(dot).toLowerCase()
}

export interface EcadThemeActionProps {
  /** Absolute path of the previewed file, supplied by the document action seat. */
  readonly absolutePath?: string
}

/**
 * Render the light/dark toggle for KiCad documents, plus a "follow host"
 * reset when an explicit override is active.
 */
export function EcadThemeAction({ absolutePath }: EcadThemeActionProps): ReactNode {
  const theme = useEcadThemeMode()
  const override = useEcadThemeOverride()
  if (!ECAD_EXTENSIONS.has(extensionOf(absolutePath))) return null

  const target: EcadThemeMode = theme === 'dark' ? 'light' : 'dark'
  const label = target === 'light' ? COPY.viewer.ecadThemeLight : COPY.viewer.ecadThemeDark

  return createElement(
    'span',
    { style: { display: 'inline-flex', alignItems: 'center', gap: 4 } },
    createElement(
      'button',
      {
        type: 'button',
        title: COPY.viewer.ecadThemeToggleTitle,
        style: BUTTON,
        'data-ecad-theme-toggle': target,
        onClick: () => setEcadThemeOverride(target),
      },
      label,
    ),
    override === undefined
      ? null
      : createElement(
          'button',
          {
            type: 'button',
            title: COPY.viewer.ecadThemeFollowHostTitle,
            style: BUTTON,
            'data-ecad-theme-reset': true,
            onClick: () => setEcadThemeOverride(undefined),
          },
          COPY.viewer.ecadThemeFollowHost,
        ),
  )
}
