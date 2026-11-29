/**
 * Copy for the document-rendering surfaces, backed by the same DSH locale
 * namespace as `../copy.ts`.
 *
 * The dictionaries are flat `{name}` templates in `../locales.ts`; this module
 * keeps the structured read API so the bodies do not carry a `t` seat. Reads go
 * through the active locale at call time, and DSH's renderer re-renders the
 * document slot on a language change.
 *
 * Extension names, viewer verbs and unit symbols are not translated.
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/copy
 */

import { translateCopy } from '../copy.js'

export const DOCUMENT_COPY = {
  /** Toolbar labels for the document viewer menu. */
  viewer: {
    get schematic(): string { return translateCopy('document.viewer.schematic') },
    get pcb(): string { return translateCopy('document.viewer.pcb') },
    get model(): string { return translateCopy('document.viewer.model') },
  },
  /** Progress and state lines. */
  state: {
    get loading(): string { return translateCopy('document.state.loading') },
    get stepLoading(): string { return translateCopy('document.state.stepLoading') },
    tooLarge: (limit: string): string => translateCopy('document.state.tooLarge', { limit }),
    parseFailed: (message: string): string => translateCopy('document.state.parseFailed', { message }),
    renderFailed: (message: string): string => translateCopy('document.state.renderFailed', { message }),
    get aborted(): string { return translateCopy('document.state.aborted') },
    /** Shown when the WebGL canvas cannot be created (no GPU, blocklisted driver). */
    get noWebgl(): string { return translateCopy('document.state.noWebgl') },
    get stepInvalid(): string { return translateCopy('document.state.stepInvalid') },
    get wasmFailed(): string { return translateCopy('document.state.wasmFailed') },
    /** `format` is a format name (`STL`, `3MF`), never a file name. */
    modelLoading: (format: string): string => translateCopy('document.state.modelLoading', { format }),
    modelInvalid: (format: string): string => translateCopy('document.state.modelInvalid', { format }),
    /** `name` is the reference the document declared, not a resolved path. */
    modelMissing: (format: string, name: string): string =>
      translateCopy('document.state.modelMissing', { format, name }),
  },
  /** Interaction hints overlaid on a rendered document. */
  hint: {
    get schematic(): string { return translateCopy('document.hint.schematic') },
    get model(): string { return translateCopy('document.hint.model') },
  },
  /**
   * The mesh-format status line.
   *
   * Composed from segments rather than one template so nothing has to render a
   * placeholder it has no value for: a model with no materials simply has one
   * segment fewer, instead of "0 种材质" pretending to be information.
   */
  model: {
    get separator(): string { return translateCopy('document.model.separator') },
    get unitUnknown(): string { return translateCopy('document.model.unitUnknown') },
    unit: (unit: string): string => translateCopy('document.model.unit', { unit }),
    objects: (count: number): string => translateCopy('document.model.objects', { count }),
    materials: (count: number): string => translateCopy('document.model.materials', { count }),
    warnings: (count: number): string => translateCopy('document.model.warnings', { count }),
    /** The tooltip listing the companions that could not be read. */
    missing: (list: string): string => translateCopy('document.model.missing', { list }),
  },
  /** The contextual document-header action (§7). */
  action: {
    get solidcraft(): string { return translateCopy('document.actions.solidcraft') },
    solidcraftTitle: (name: string): string => translateCopy('document.actions.solidcraftTitle', { name }),
    get solidcraftOpening(): string { return translateCopy('document.actions.solidcraftOpening') },
    get solidcraftNotConfigured(): string { return translateCopy('document.actions.solidcraftNotConfigured') },
    get solidcraftNoGui(): string { return translateCopy('document.actions.solidcraftNoGui') },
    solidcraftLaunched: (name: string): string => translateCopy('document.actions.solidcraftLaunched', { name }),
    solidcraftFailed: (detail: string): string => translateCopy('document.actions.solidcraftFailed', { detail }),
  },
  /** Child-sheet disclosure under a schematic. */
  sheets: {
    title: (count: number): string => translateCopy('document.sheets.title', { count }),
    missing: (label: string): string => translateCopy('document.sheets.missing', { label }),
    found: (label: string): string => translateCopy('document.sheets.found', { label }),
    get hint(): string { return translateCopy('document.sheets.hint') },
  },
}
