/**
 * Optional host primitives, read at runtime.
 *
 * `@deepseek-ai/dsh-client-ui-primitives` is a platform seed module of the DSH
 * web shell, so the client bundle requires it rather than shipping a copy. Its
 * export set still grows with the host: `MenuItemButton` (the native menu row
 * the Add plugin menu draws) exists on current DSH builds and is absent on
 * older ones. Anything looked up here must therefore have a fallback at its
 * call site.
 *
 * The lookup is dynamic and wrapped: a module shim may throw on an unknown
 * export instead of answering `undefined`, and both mean "this host does not
 * have it".
 *
 * @module @huaqiu/dsh-plugin-market/client/primitives
 */
import type { ReactElement, ReactNode } from 'react'
import * as primitives from '@deepseek-ai/dsh-client-ui-primitives'

/** The host's menu row (`MenuItemButton`), narrowed to what the menu item passes. */
export interface HostMenuItemButtonProps {
  readonly children?: ReactNode
  readonly icon?: ReactNode
  readonly onSelect?: () => void
}

/** A host primitive component. */
export type HostMenuItemButtonComponent = (props: HostMenuItemButtonProps) => ReactElement

function componentOf(name: string): HostMenuItemButtonComponent | null {
  let value: unknown
  try {
    value = (primitives as unknown as Record<string, unknown>)[name]
  } catch {
    return null
  }
  if (typeof value === 'function') return value as HostMenuItemButtonComponent
  if (value !== null && typeof value === 'object' && '$$typeof' in (value as object)) {
    return value as unknown as HostMenuItemButtonComponent
  }
  return null
}

/** The host's own menu row, or null on hosts that predate it. */
export const HostMenuItemButton: HostMenuItemButtonComponent | null = componentOf('MenuItemButton')
