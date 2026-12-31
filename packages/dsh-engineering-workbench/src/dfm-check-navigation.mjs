export const DFM_CHECK_TOOL = 'hardware_dfm_check'
export const DFM_CHECK_SOURCES = ['kicad', 'altium', 'allegro', 'gerber']

function validPublishedDataset(value) {
  return value === undefined || (
    !!value
    && typeof value === 'object'
    && typeof value.datasetId === 'string'
    && value.datasetId.trim().length > 0
    && value.datasetId.length <= 256
    && typeof value.directory === 'string'
    && value.directory.trim().length > 0
    && value.directory.length <= 4096
  )
}

/**
 * Only successful headless DFM checks that carry a resolvable input artifact
 * and a per-call identity can drive the embedded Gerber tab. A failure result
 * has no `ok: true` and must never open a half-checked board.
 */
export function validDfmCheck(value) {
  return !!value
    && value.ok === true
    && value.status === 'completed'
    && DFM_CHECK_SOURCES.includes(value.source)
    && typeof value.inputPath === 'string'
    && value.inputPath.trim().length > 0
    && value.inputPath.length <= 4096
    && typeof value.requestId === 'string'
    && Number.isFinite(value.issuedAt)
    && validPublishedDataset(value.dataset)
}

/**
 * Read successful `hardware_dfm_check` results out of the conversation tree.
 * The same result can appear in both the legacy chat projection and the Session
 * node projection, sometimes nested under `children`/`subCalls`; `requestId`
 * makes that idempotent.
 */
export function dfmChecksIn(nodes) {
  const checks = new Map()
  const visit = node => {
    if (!node || typeof node !== 'object') return
    if (node.kind === 'tool-result' && node.call?.name === DFM_CHECK_TOOL && Array.isArray(node.content)) {
      for (const block of node.content) {
        if (block?.type !== 'text' || typeof block.text !== 'string') continue
        try {
          const value = JSON.parse(block.text)
          if (validDfmCheck(value)) checks.set(value.requestId, value)
        } catch { /* Other presentation blocks carry no DFM result. */ }
      }
    }
    for (const key of ['children', 'nodes', 'subCalls']) if (Array.isArray(node[key])) node[key].forEach(visit)
  }
  nodes.forEach(visit)
  return [...checks.values()]
}
