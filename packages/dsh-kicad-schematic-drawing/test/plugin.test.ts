import { Context } from '@deepseek-ai/cordis'
import type { SkillProvider, SkillService } from '@deepseek-ai/dsh-skill'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import * as drawing from '../src/index.ts'

const root = dirname(import.meta.dirname)
const skillName = 'kicad-schematic-drawing'
const read = (file: string) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n')

test('package and patch mount one skill without tools or a client', () => {
  const pkg = JSON.parse(read(join(root, 'package.json')))
  assert.equal(pkg.name, drawing.name)
  assert.deepEqual(drawing.inject, ['skills'])
  assert.equal(pkg.dsh.client, undefined)
  const patch = pkg.dsh.bundle.patch
  assert.equal(pkg.exports['./cordis.patch.yml'], patch)
  assert.ok(pkg.files.includes('skills') && pkg.files.includes('cordis.patch.yml'))
  assert.equal(read(join(root, patch)).trim(), `- insert:
    - id: dsh-kicad-schematic-drawing
      name: '${drawing.name}'
      inject: ['skills']`)
})

test('Cordis can mount, unload and remount the drawing guide without an EDA host', async () => {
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
      const mount = ctx.plugin(drawing)
      try {
        await mount
        assert.equal(providers.size, 1)
        const [provider] = providers
        assert.ok(provider)
        const list = await provider.list({})
        assert.ok(Array.isArray(list))
        assert.equal(list.length, 1)
        const [entry] = list
        assert.equal(entry.name, skillName)
        assert.equal(entry.provider, provider.name)
        assert.deepEqual(entry.invocation, { userInvocable: true, modelInvocable: true })
        assert.ok(!('content' in entry) && entry.description.length < 120)

        const guide = await provider.get(entry, {})
        assert.ok(guide)
        const dir = join(root, 'skills', skillName)
        assert.deepEqual(guide.resourceBase, { kind: 'directory', path: dir })
        assert.equal(guide.path, join(dir, 'SKILL.md'))
        assert.equal(guide.content, read(guide.path).split('---\n').slice(2).join('---\n').trim())
        assert.ok(guide.content.length <= 1000)
        assert.match(guide.content, /布局[\s\S]*布线[\s\S]*美化/)
        assert.match(guide.content, /不发布工程/)
        for (const topic of ['kicad', 'layout', 'routing', 'aesthetics', 'verification']) {
          const file = `references/${topic}.md`
          assert.ok(guide.content.includes(`(${file})`))
          assert.ok(read(join(dir, file)).trim())
        }
        const checks = read(join(dir, 'references/verification.md'))
        for (const format of ['bom', 'netlist', 'svg']) {
          assert.ok(checks.includes(`kicad-cli sch export ${format}`))
        }
        assert.ok(!guide.content.includes('render_kicad_module_preview'))

        const signal = AbortSignal.abort()
        await assert.rejects(provider.list({ signal }), { name: 'AbortError' })
        await assert.rejects(provider.get(entry, { signal }), { name: 'AbortError' })
        assert.equal(await provider.get({ ...entry, name: 'unknown-skill' }, {}), undefined)
        assert.equal(await provider.get({ ...entry, locator: 'other' }, {}), undefined)
      } finally {
        await mount.dispose()
      }
      assert.equal(providers.size, 0)
    }
  } finally {
    unprovide()
  }
})
