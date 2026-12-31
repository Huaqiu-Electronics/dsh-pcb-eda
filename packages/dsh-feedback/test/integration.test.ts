import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FeedbackService } from '../src/service.js'
import { createFeedbackTools, TOOL_NAMES } from '../src/tools.js'

describe('product integration', () => {
  it('ships the feedback dependency, activation row, and matching ledger', () => {
    const root = resolve(import.meta.dirname, '../../..')
    const manifest = JSON.parse(readFileSync(resolve(root, 'packages/hardware-engineering/package.json'), 'utf8'))
    expect(manifest.dependencies['@huaqiu/dsh-feedback']).toBe('workspace:*')
    expect(readFileSync(resolve(root, 'packages/hardware-engineering/cordis.patch.yml'), 'utf8')).toContain("name: '@huaqiu/dsh-feedback'")
    expect(readFileSync(resolve(root, 'packages/hardware-engineering/src/index.ts'), 'utf8')).toContain("name: '@huaqiu/dsh-feedback'")
    expect(readFileSync(resolve(root, 'scripts/utils/packages.mjs'), 'utf8')).toContain("'@huaqiu/dsh-feedback'")
  })
  it('exposes draft/list tools without a submit tool or credential parameters', async () => {
    const tools = createFeedbackTools(new FeedbackService())
    expect(tools.map((tool) => tool.name)).toEqual([...TOOL_NAMES])
    const result = await tools[0]!.execute({ title: 'PCB issue', description: 'Reproduction steps' }, {} as never)
    expect(result).toMatchObject({ status: 'needs_user_action', kind: 'submit' })
    expect(JSON.stringify(tools.map((tool) => tool.parameters))).not.toMatch(/"(email|code|token|cookie)"/)
  })
})
