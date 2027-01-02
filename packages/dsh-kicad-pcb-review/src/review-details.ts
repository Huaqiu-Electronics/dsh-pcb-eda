import { workspaceReaderFor, type WorkspaceReadWire } from '@huaqiu/dsh-plugin-utils/workspace-files'
import { inspectBoard, layoutTargets, nativeFindings } from './board.js'
import type { PcbFinding, PcbReview } from './result.js'

interface ArtifactSource {
  readonly path: string
  readonly kind: 'schematic' | 'pcb'
  readonly revision: string
  readonly bytes: number
  readonly mtimeMs?: number
  readonly text: string
}

/** Saved text of one authorized .kicad_pcb via the hardware-artifacts host route. */
async function loadArtifactSource(artifactPath: string, options: {
  readonly signal?: AbortSignal
  readonly expectedRevision?: string
  readonly session?: string
  readonly cwd?: string
} = {}): Promise<ArtifactSource> {
  const params = new URLSearchParams({ path: artifactPath })
  if (options.expectedRevision !== undefined && options.expectedRevision !== '') params.set('revision', options.expectedRevision)
  if (options.session !== undefined && options.session !== '') params.set('session', options.session)
  if (options.cwd !== undefined && options.cwd !== '') params.set('cwd', options.cwd)
  const response = await fetch(`/api/v1/hardware/source?${params.toString()}`,
    options.signal === undefined ? {} : { signal: options.signal })
  const body = await response.json().catch(() => undefined) as
    { ok?: boolean; error?: { code?: string; message?: string }; [key: string]: unknown } | undefined
  if (!response.ok || body?.ok === false) {
    throw new Error(body?.error?.message ?? `HTTP ${response.status}`)
  }
  return body as unknown as ArtifactSource
}

export type ReviewFiles = WorkspaceReadWire

/** scopeOf/newReport produces a local Host absolute path, not a path on the
 * selected remote agent execution host. Bind that path to the card's session. */
async function readJson(files: ReviewFiles, session: string, path: string, signal: AbortSignal) {
  const result = await workspaceReaderFor(files, { sessionId: session }).readBytes(session, path, {}, signal)
  if (!result.ok || !result.value.eof) throw new Error('Unable to read the complete review file')
  return JSON.parse(new TextDecoder().decode(result.value.data))
}

export function prioritizeFindings(findings: readonly PcbFinding[]) {
  const priority = (finding: PcbFinding) => finding.comparison === 'savedOnly' ? 4
    : finding.rule && finding.severity === 'error' ? -1
    : finding.source === 'layout' ? 0
    : finding.severity === 'error' ? 1 : finding.severity === 'excluded' ? 3 : 2
  return [...findings].sort((a, b) => priority(a) - priority(b))
}

export async function loadReviewDetails(review: PcbReview, files: ReviewFiles, session: string, signal: AbortSignal) {
  const reportPath = review.artifact.match(/^(.*[\\/]\.pcb-review)[\\/]review-[0-9a-f-]+[\\/]review\.json$/i)
  if (!reportPath) throw new Error('Invalid review report path')
  const report = await readJson(files, session, review.artifact, signal) as PcbReview
  if (report.version !== review.version || report.boardPath !== review.boardPath || report.revision !== review.revision
      || !Array.isArray(report.findings)) throw new Error('The report does not belong to this PCB review')
  let findings = report.findings
  if (!report.environment && findings.some(item => !item.locations.length && !item.schematicLocations?.length)) {
    try {
      const source = await loadArtifactSource(review.boardPath, { session, signal, expectedRevision: review.revision })
      if (source.revision === review.revision) {
        const { locations, references } = inspectBoard(source.text)
        findings = findings.map(item => item.source === 'layout' && !item.locations.length
          ? { ...item, locations: layoutTargets(references, `${item.title} ${item.evidence ?? ''}`) } : item)
        const nativePath = review.drcPath?.match(/^(.*[\\/]\.pcb-review)[\\/]analysis-[0-9a-f-]+[\\/]native-drc\.json$/i)
        if (review.drcPath && nativePath && nativePath[1] === reportPath[1]) {
          const native = await readJson(files, session, review.drcPath, signal) as Record<string, unknown>
          const reconstructed = nativeFindings(native, locations, references)
          let nativeIndex = 0
          findings = findings.map(item => {
            if (item.source === 'layout') return item
            const resolved = reconstructed[nativeIndex++]
            if (item.locations.length || resolved?.source !== item.source || resolved.title !== item.title || !resolved.locations.length) return item
            return { ...item, locations: resolved.locations }
          })
        }
      }
    } catch {
      signal.throwIfAborted()
      // The complete saved report still supports targets from the reviewed revision.
    }
  }
  return prioritizeFindings(findings)
}
