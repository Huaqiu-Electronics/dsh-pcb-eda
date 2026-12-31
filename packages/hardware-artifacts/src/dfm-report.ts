/**
 * Normalized HQDFM headless DFM findings and parser for the verified `0.0.1`
 * `*_result.json` report.
 *
 * Verified contract (HQDFM Lite `0.0.1`, Windows x64):
 * - Passing `--gerber-path <dir> --reportpath <dir> --dsh-token <token>` puts
 *   HQDFM into its built-in headless DSH report mode: `main` runs `exec()` with
 *   `quitOnLastWindowClosed(false)` and exits with `GetDshReportExitCode()`.
 * - Exit codes: `0` = report written; `1` = token authentication failed;
 *   `2` = PCB/Gerber input load failed; `3` = BOM/coordinate file load failed.
 * - The output file is `<reportDir>/<some-prefix>_result.json` (the prefix is
 *   derived from a parent directory name, so callers must scan the report dir
 *   rather than hardcode a filename). Content is UTF-8 JSON (no BOM).
 * - Top-level keys are rule categories (`"Annular Ring Size"`, …). Each category
 *   is `{ state, display, check: [{ layer, info: [ruleItem] }] | null }`.
 *   A `ruleItem` is `{ item, rule, state, info: [measurement] | null }` with
 *   `state` 1 = normal, 2 = warning, 3 = abnormal; `measurement` carries
 *   `{ layer: string | string[], val, tip, result: { coord: { spt, ept } } | array | null }`.
 *
 * @module
 */
import type { DfmSource } from './dfm-export.js'

export interface DfmFinding {
  readonly code?: string
  readonly severity: 'error' | 'warning' | 'info'
  readonly title: string
  readonly description?: string
  readonly designator?: string
  readonly layer?: string
  readonly location?: {
    readonly x?: number
    readonly y?: number
    readonly unit?: string
  }
  readonly recommendation?: string
}

export interface DfmAnalysisResult {
  readonly status: 'completed' | 'failed' | 'cancelled'
  readonly source: DfmSource
  readonly summary?: {
    readonly errors: number
    readonly warnings: number
    readonly passed: number
  }
  readonly findings: readonly DfmFinding[]
  readonly reportPath?: string
  readonly outputOdbPath?: string
  /** Managed Gerber dataset the embedded DFM tab can adopt without re-exporting. */
  readonly dataset?: {
    readonly datasetId: string
    readonly directory: string
  }
  readonly error?: {
    readonly code: string
    readonly message: string
  }
}

export interface ParsedDfmReport {
  readonly summary: { readonly errors: number; readonly warnings: number; readonly passed: number }
  readonly findings: DfmFinding[]
  readonly ruleCount: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function severityForState(state: number): 'error' | 'warning' | 'info' {
  if (state === 2) return 'warning'
  if (state === 3) return 'error'
  return 'info'
}

function asLayerStrings(value: unknown): string[] {
  if (typeof value === 'string') return value.trim() === '' ? [] : [value.trim()]
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
      .map(entry => entry.trim())
  }
  return []
}

function finiteCoord(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string' && value.trim() !== '') {
    const num = Number(value)
    return Number.isFinite(num) ? num : undefined
  }
  return undefined
}

function pointOf(value: unknown): { x: number; y: number } | undefined {
  if (!isRecord(value) || !isRecord(value.coord) || !isRecord(value.coord.spt)) return undefined
  const x = finiteCoord(value.coord.spt.x)
  const y = finiteCoord(value.coord.spt.y)
  return x === undefined || y === undefined ? undefined : { x, y }
}

function locationOf(result: unknown): { x: number; y: number; unit: string } | undefined {
  const direct = pointOf(result)
  if (direct !== undefined) return { ...direct, unit: 'mm' }
  if (Array.isArray(result)) {
    for (const entry of result) {
      const point = pointOf(entry)
      if (point !== undefined) return { ...point, unit: 'mm' }
    }
  }
  return undefined
}

/**
 * Parse verified `*_result.json` text into normalized findings.
 *
 * Rule items (`{ item, rule, state, info }`) are the atomic check results: HQDFM
 * repeats category `display` values such as `"Normal"` even when a nested rule
 * item failed, so pass/fail is never read from category `display`. Throws when
 * the payload is not a plausible HQDFM report (so empty/corrupt output is never
 * reported as a clean board).
 */
export function parseHqdfmReport(text: string): ParsedDfmReport {
  let root: unknown
  try {
    const textClean = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text
    root = JSON.parse(textClean) as unknown
  } catch {
    throw new Error('HQDFM report is not valid JSON')
  }
  if (!isRecord(root) || Object.keys(root).length === 0) {
    throw new Error('HQDFM report root is not a non-empty category object')
  }

  const summary = { errors: 0, warnings: 0, passed: 0 }
  const findings: DfmFinding[] = []
  let ruleCount = 0

  for (const [categoryName, categoryValue] of Object.entries(root)) {
    if (!isRecord(categoryValue)) continue
    const groups = Array.isArray(categoryValue.check) ? categoryValue.check : []
    for (const groupValue of groups) {
      if (!isRecord(groupValue)) continue
      const groupLayer = typeof groupValue.layer === 'string' ? groupValue.layer.trim() : ''
      const ruleItems = Array.isArray(groupValue.info) ? groupValue.info : []
      for (const ruleValue of ruleItems) {
        if (!isRecord(ruleValue)) continue
        if (typeof ruleValue.item !== 'string' || typeof ruleValue.state !== 'number') continue
        const state = ruleValue.state
        if (state !== 1 && state !== 2 && state !== 3) continue
        ruleCount += 1
        if (state === 1) summary.passed += 1
        else if (state === 2) summary.warnings += 1
        else summary.errors += 1
        if (state === 1) continue

        const ruleItem = ruleValue.item
        const leaves = Array.isArray(ruleValue.info)
          ? ruleValue.info.filter((entry): entry is Record<string, unknown> => isRecord(entry))
          : []
        const layers = new Set<string>()
        if (groupLayer !== '') layers.add(groupLayer)
        let firstVal: string | undefined
        let firstLocation: { x: number; y: number; unit: string } | undefined
        let recommendation: string | undefined
        for (const leaf of leaves) {
          for (const itemLayer of asLayerStrings(leaf.layer)) layers.add(itemLayer)
          if (firstVal === undefined && (typeof leaf.val === 'string' || typeof leaf.val === 'number')) {
            firstVal = String(leaf.val)
          }
          if (recommendation === undefined && typeof leaf.tip === 'string' && leaf.tip.trim() !== '') {
            recommendation = leaf.tip.trim()
          }
          if (firstLocation === undefined) firstLocation = locationOf(leaf.result)
        }
        const layer = [...layers].join(', ')
        const rule = typeof ruleValue.rule === 'string' && ruleValue.rule !== '-,-,-' && ruleValue.rule.trim() !== ''
          ? ruleValue.rule
          : undefined
        const descriptionParts: string[] = []
        if (firstVal !== undefined && firstVal !== '') descriptionParts.push(`value: ${firstVal}`)
        if (rule !== undefined) descriptionParts.push(`rule: ${rule}`)
        if (leaves.length > 1) descriptionParts.push(`${String(leaves.length)} locations reported`)

        findings.push({
          code: ruleItem,
          severity: severityForState(state),
          title: `${categoryName} / ${ruleItem}`,
          ...(descriptionParts.length === 0 ? {} : { description: descriptionParts.join('; ') }),
          ...(layer === '' ? {} : { layer }),
          ...(firstLocation === undefined ? {} : { location: firstLocation }),
          ...(recommendation === undefined ? {} : { recommendation }),
        })
      }
    }
  }

  if (ruleCount === 0) {
    throw new Error('HQDFM report contains no recognizable rule items')
  }
  return { summary, findings, ruleCount }
}

/** Replace every occurrence of a secret (and its URI-encoded form) in text. */
export function redactToken(text: string, token: string | undefined): string {
  let out = text
  if (token !== undefined && token !== '') {
    out = out.split(token).join('[redacted]')
    const encoded = encodeURIComponent(token)
    if (encoded !== token) out = out.split(encoded).join('[redacted]')
  }
  return out
}
