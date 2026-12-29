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
    - id: dsh-kicad-schematic-generation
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
        assert.equal(candidate.name, 'kicad-schematic-generation')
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
        assert.ok(skill.content.length <= 750, 'Keep details in the specialist skills')
        assert.doesNotMatch(skill.content, /必须|^#+\s*\d/m)
        assert.match(skill.content, /BOM[\s\S]*网表[\s\S]*主智能体直接使用 Python[\s\S]*布局布线/)
        assert.doesNotMatch(skill.content + read(join(dirname(file), 'references/drawing-prompt.md')), /generate_kicad_schematic|eda-module-search|华秋|huaqiu_pn|标准库|本地库/)
        assert.match(skill.content, /自行绘制前.*drawing-prompt\.md/)
        assert.match(skill.content, /实体导线.*网络标签/)
        for (const asset of ['references/drawing-prompt.md', 'scripts/prepare_inputs.py', 'scripts/compare_netlist.py', 'scripts/check_footprints.py']) {
          assert.ok(read(join(dirname(file), asset)).trim())
        }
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

test('only the skill is exposed even with the former delegation flag enabled', () => {
  const previous = process.env.DSH_ENABLE_SCHEMATIC_SUBAGENT
  process.env.DSH_ENABLE_SCHEMATIC_SUBAGENT = '1'
  try {
    const ctx = {
      inject() { assert.fail('unexpected tool or subagent injection') },
      effect(run: () => unknown) { run() },
      tools: { register() { assert.fail('unexpected tool registration') } },
      skills: { registerProvider() {} },
    }
    workflow.apply(ctx as never)
  } finally {
    if (previous === undefined) delete process.env.DSH_ENABLE_SCHEMATIC_SUBAGENT
    else process.env.DSH_ENABLE_SCHEMATIC_SUBAGENT = previous
  }
})
