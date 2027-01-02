import { expect, it, vi } from 'vitest'
import descriptor from '@deepseek-ai/dsh-api-workspace-files/remote'
import { loadReviewDetails, type ReviewFiles } from '../src/review-details'
import type { PcbReview } from '../src/result'

it('reads the complete local Host review artifact using the RC.2 codec', async () => {
  const report: PcbReview = { ok: true, version: 1, revision: 'v', boardPath: 'C:/work/board.kicad_pcb', artifact: 'C:/work/.pcb-review/review-abcd/review.json', parityChecked: false, findings: [] }
  const data = new TextEncoder().encode(JSON.stringify(report))
  const readBytes = vi.fn<ReviewFiles['readBytes']>(async (session, location, options) => {
    expect(() => descriptor.methods['workspaceFiles/readBytes'].input({ strict: true }).create().parse({ workspaceFileScopeId: session, location, options })).not.toThrow()
    return { ok: true, value: { absolutePath: location.path, version: 'fixture', offset: 0, data, eof: true } }
  })
  const signal = new AbortController().signal
  await expect(loadReviewDetails(report, { readBytes }, 'session', signal)).resolves.toEqual([])
  expect(readBytes).toHaveBeenCalledWith('session', { path: report.artifact }, {}, signal)
  await expect(loadReviewDetails({ ...report, artifact: '.pcb-review/review-abcd/review.json' }, { readBytes }, 'session', signal)).rejects.toThrow()
  expect(readBytes).toHaveBeenCalledTimes(1)
})
