import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import type { SkillProvider, SkillRegistry } from '@deepseek-ai/dsh-skill'
import * as plugin from '../src/index.ts'

test('mounting and unloading owns the catalog and KiCad tools and skill', async () => {
  const ctx = new Context()
  const tools = new Set<string>()
  const providers = new Set<SkillProvider>()
  const registerProvider: SkillRegistry['registerProvider'] = create => {
    const provider = create({ signal: new AbortController().signal, invalidate() {} })
    providers.add(provider)
    return () => { providers.delete(provider) }
  }
  ctx.provide('tools', { register(tool: { name: string }) {
    assert.ok(!tools.has(tool.name))
    tools.add(tool.name)
    return () => { tools.delete(tool.name) }
  } })
  ctx.provide('skills', { registerProvider })
  ctx.provide('fs', {})
  ctx.provide('sandboxPolicy', {})
  try {
    for (let i = 0; i < 2; i++) {
      const mount = ctx.plugin(plugin)
      await mount
      assert.equal(tools.size, 6)
      assert.equal(providers.size, 1)
      const [provider] = providers
      assert.ok(provider)
      const list = await provider.list({})
      assert.ok(Array.isArray(list) && list.length === 1)
      const [entry] = list
      assert.equal(entry.name, 'kicad-part-selection')
      const guide = await provider.get(entry, {})
      assert.ok(guide && guide.content.length <= 1000)
      assert.doesNotMatch(guide.content, /import_kicad_symbol|localize_kicad_module_footprints/)
      for (const name of ['search_hqsch_parts', 'get_kicad_datasheet', 'get_kicad_component_models', 'import_kicad_component']) assert.ok(guide.content.includes(name), name)
      await mount.dispose()
      assert.equal(tools.size, 0)
      assert.equal(providers.size, 0)
    }
  } finally {
    await ctx.fiber.dispose()
  }
})

test('search works without optional services and import waits for both write services', async () => {
  const ctx = new Context()
  const names = new Set<string>()
  ctx.provide('tools', { register(tool: { name: string }) {
    names.add(tool.name)
    return () => { names.delete(tool.name) }
  } })
  try {
    const mount = ctx.plugin(plugin)
    await mount
    assert.equal(names.size, 5)
    assert.ok(names.has('search_hqsch_parts'))
    ctx.provide('fs', {})
    await new Promise(resolve => setImmediate(resolve))
    assert.ok(!names.has('import_kicad_component'))
    ctx.provide('sandboxPolicy', {})
    await new Promise(resolve => setImmediate(resolve))
    assert.ok(names.has('import_kicad_component'))
    await mount.dispose()
    assert.equal(names.size, 0)
  } finally { await ctx.fiber.dispose() }
})
