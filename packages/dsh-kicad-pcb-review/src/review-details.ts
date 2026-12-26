import { loadArtifactSource } from '../../dsh-hardware-ui/src/client/transport.js'
import { inspectBoard, layoutTargets, nativeFindings } from './board.js'
import type { PcbFinding, PcbReview } from './result.js'

export interface ReviewFiles {
  readBytes(session: string, path: string, options: Record<string, never>, signal: AbortSignal): Promise<
    { ok: true; value: { data: Uint8Array; eof: boolean } } | { ok: false }
  >
}

async function readJson(files: ReviewFiles, session: string, path: string, signal: AbortSignal) {
  const result = await files.readBytes(session, path, {}, signal)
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
