import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import type { SkillProvider, SkillService } from '@deepseek-ai/dsh-skill'
import * as plugin from '../src/index.ts'

test('mounting and unloading owns only the eda-module-search tools and skill', async () => {
  delete process.env.DSH_ENABLE_EDA_SEARCH
  const ctx = new Context()
  const tools = new Set<string>()
  const providers = new Set<SkillProvider>()
  const registerProvider: SkillService['registerProvider'] = create => {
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
    const disabled = ctx.plugin(plugin)
    await disabled
    assert.equal(tools.size, 0)
    assert.equal(providers.size, 0)
    await disabled.dispose()
    process.env.DSH_ENABLE_EDA_SEARCH = '1'
    for (let i = 0; i < 2; i++) {
      const mount = ctx.plugin(plugin)
      await mount
      assert.equal(tools.size, 4)
      assert.equal(providers.size, 1)
      const [provider] = providers
      assert.ok(provider)
      const list = await provider.list({})
      assert.ok(Array.isArray(list) && list.length === 1)
      const [entry] = list
      assert.equal(entry.name, 'eda-module-search')
      const guide = await provider.get(entry, {})
      assert.ok(guide && guide.content.length <= 1000)
      for (const name of tools) assert.ok(guide.content.includes(name), name)
      await mount.dispose()
      assert.equal(tools.size, 0)
      assert.equal(providers.size, 0)
    }
  } finally {
    await ctx.fiber.dispose()
  }
})
