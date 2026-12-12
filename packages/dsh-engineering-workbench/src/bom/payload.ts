/**
 * The answer every BOM read returns.
 *
 * Client-safe: both halves import this type, so the panel and the host cannot drift
 * on what a read contains. Groups travel with the document because they are derived
 * and the host already computed them — sending only the document would make the
 * panel re-derive them and risk a different grouping from the one the store used.
 *
 * @module
 */

import type { BomGroup } from './grouping'
import type { BomDocument } from './model'

export interface BomPayload {
  projectPath: string
  projectId: string
  document: BomDocument
  groups: BomGroup[]
  /** True when this answer came from a fresh design extraction. */
  synced: boolean
  warning?: string
}
