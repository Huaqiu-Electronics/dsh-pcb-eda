import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { selectPlugins, stalePlugins } from '../dev-edge-headless.mjs'
import { repoRoot, workspaceDshPlugins } from '../utils/packages.mjs'

test('the local launcher selects exactly the workspace catalog entries usable without hqEdge', () => {
  const catalog = JSON.parse(readFileSync(join(repoRoot, 'release-manifest/plugins-release-manifest.json')))
  const local = new Set(workspaceDshPlugins().map(pkg => pkg.name))
  const expected = Object.keys(catalog.plugins).filter(name => local.has(name) && !catalog.plugins[name].requiresHqEdge)
  const actual = selectPlugins().map(pkg => pkg.name)
  assert.deepEqual(actual.sort(), expected.sort())
  assert.ok(actual.includes('@huaqiu/dsh-kicad'))
  assert.ok(actual.includes('@huaqiu/dsh-hqsch'))
  assert.ok(!actual.includes('@huaqiu/hardware-engineering'))
})

test('relaunch removes stale local bundles and reactivates disabled catalog links', () => {
  const plugins = selectPlugins()
  const profile = {
    dependencies: {
      '@huaqiu/hardware-engineering': 'link:' + join(repoRoot, 'packages/hardware-engineering'),
      '@huaqiu/dsh-auth': 'link:' + join(repoRoot, 'packages/dsh-auth'),
    },
    dsh: { profile: { bundles: [
      '@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app',
      '@huaqiu/hardware-engineering', '@huaqiu/dsh-kicad',
    ] } },
  }
  assert.deepEqual(stalePlugins(profile, plugins), ['@huaqiu/hardware-engineering', '@huaqiu/dsh-auth'])
  profile.dsh.profile.bundles.push('other-plugin')
  assert.throws(() => stalePlugins(profile, plugins), /separate DSH_HOME/)
})
