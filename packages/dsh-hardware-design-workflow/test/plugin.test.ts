import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import type { SkillProvider, SkillService } from '@deepseek-ai/dsh-skill'
import * as workflow from '../src/index.ts'

const root = dirname(import.meta.dirname)
const read = (file: string) => readFileSync(join(root, file), 'utf8')

test('the standalone patch and package expose only the workflow plugin', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.name, workflow.name)
  assert.deepEqual(workflow.inject, ['skills'])
  const patch = pkg.dsh.bundle.patch
  assert.equal(pkg.exports['./cordis.patch.yml'], patch)
  assert.ok(pkg.files.includes('skills') && pkg.files.includes('cordis.patch.yml'))
  assert.equal(read(patch).replaceAll('\r\n', '\n').trim(), `- insert:
    - id: dsh-hardware-design-workflow
      name: '${workflow.name}'
      inject: ['skills']`)
})

test('Cordis mounts, unloads and remounts one compact workflow with no EDA services', async () => {
  const ctx = new Context()
  const providers = new Set<SkillProvider>()
  const registerProvider: SkillService['registerProvider'] = create => {
    const controller = new AbortController()
    const provider = create({ signal: controller.signal, invalidate() {} })
    providers.add(provider)
    return () => {
      providers.delete(provider)
      controller.abort()
    }
  }
  const unprovide = ctx.provide('skills', { registerProvider })
  try {
    for (let i = 0; i < 2; i++) {
      const mount = ctx.plugin(workflow)
      try {
        await mount
        assert.equal(providers.size, 1)
        const [provider] = providers
        assert.ok(provider)
        const list = await provider.list({})
        assert.ok(Array.isArray(list))
        assert.equal(list.length, 1)
        const [candidate] = list
        assert.equal(candidate.name, 'hardware-design-workflow')
        assert.equal(candidate.provider, provider.name)
        assert.deepEqual(candidate.invocation, { modelInvocable: true, userInvocable: true })
        assert.ok(candidate.description.length <= 120)
        assert.ok(!('content' in candidate))
        const skill = await provider.get(candidate, {})
        assert.ok(skill)
        const file = join('skills', candidate.name, 'SKILL.md')
        assert.equal(skill.path, join(root, file))
        assert.deepEqual(skill.resourceBase, { kind: 'directory', path: dirname(skill.path) })
        assert.ok(read(file).replaceAll('\r\n', '\n').trim().endsWith(skill.content))
        assert.ok(skill.content.length <= 1000, 'Keep details in the specialist skills')
        assert.match(skill.content, /hardware-design-brief/)
        assert.match(skill.content, /03 模块复用.*eda-module-search/)
        assert.match(skill.content, /04 器件选型.*kicad-part-selection/)
        assert.match(skill.content, /05 详细电路.*BOM 和网表/)
        assert.ok(skill.content.includes('(references/connectivity.md)'))
        assert.ok(read(join(dirname(file), 'references/connectivity.md')).trim())
        assert.match(skill.content, /07 原理图绘制.*kicad-schematic-drawing.*通用文件编辑或项目脚本/)
        assert.match(skill.content, /到 07 结束/)
        assert.equal(await provider.get({ ...candidate, locator: 'other' }, {}), undefined)
        const signal = AbortSignal.abort()
        await assert.rejects(provider.get(candidate, { signal }), { name: 'AbortError' })
      } finally {
        await mount.dispose()
      }
      assert.equal(providers.size, 0)
    }
  } finally {
    unprovide()
  }
})
