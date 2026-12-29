import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkProfile, completePluginRoot, readEdgeCatalog } from '../dev-edge-headless.mjs'
import { repoRoot } from '../utils/packages.mjs'

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'edge-headless-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function writeJson(file, value) {
  writeFileSync(file, JSON.stringify(value))
}

test('Edge Headless uses the matching plugin catalog, including hqEdge consumers', t => {
  const dir = join(repoRoot, 'release-manifest')
  const plugins = readEdgeCatalog(dir)
  assert.equal(plugins['@huaqiu/dsh-eda-host'].requiresHqEdge, true)
  assert.equal(plugins['@huaqiu/dsh-tool-plugin-update'].requiresHqEdge, true)
  assert.ok(!Object.hasOwn(plugins, '@huaqiu/hardware-engineering'))

  const other = scratch(t)
  const runtime = JSON.parse(readFileSync(join(dir, 'edge-headless-release-manifest.json')))
  writeJson(join(other, 'edge-headless-release-manifest.json'), runtime)
  writeJson(join(other, 'plugins-release-manifest.json'), { manifestPackageVersion: '0.0.0' })
  assert.throws(() => readEdgeCatalog(other), /same release package/)
})

test('only pinned external plugins supplement the generated workspace links', t => {
  const root = scratch(t)
  const installed = scratch(t)
  const source = join(installed, '@huaqiu', 'external')
  mkdirSync(source, { recursive: true })
  mkdirSync(join(installed, '@huaqiu', 'node_modules'))
  mkdirSync(join(installed, '@huaqiu', 'stale'))
  const local = { version: '1.0.0', targetHosts: ['kicad'] }
  const catalog = { '@huaqiu/local': { version: '1.0.0', hosts: ['kicad'] } }
  const build = { plugins: { external: { version: '2.0.0' } }, deps: {} }
  const file = join(root, 'manifest.json')
  writeJson(file, { plugins: { '@huaqiu/local': local } })
  assert.throws(() => completePluginRoot(root, installed, catalog, build), /Missing external@2.0.0/)
  writeJson(join(source, 'package.json'), { name: 'external', version: '1.0.0' })
  assert.throws(() => completePluginRoot(root, installed, catalog, build), /Expected external@2.0.0/)
  writeJson(join(source, 'package.json'), { name: 'external', version: '2.0.0' })
  completePluginRoot(root, installed, catalog, build)
  assert.equal(readlinkSync(join(root, 'external')), source)
  assert.deepEqual(JSON.parse(readFileSync(file)).plugins, {
    '@huaqiu/local': local,
    external: { version: '2.0.0' },
  })
  writeJson(file, { plugins: { stale: local } })
  assert.throws(() => completePluginRoot(root, installed, catalog, build), /differs from the HQ Edge bundle/)
})

test('Edge Headless rejects a shared Workbench profile before modifying it', t => {
  const home = scratch(t)
  const profile = join(home, 'profiles', 'web')
  mkdirSync(profile, { recursive: true })
  const file = join(profile, 'package.json')
  const bundles = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']
  writeJson(file, { dsh: { profile: { bundles } } })
  checkProfile(home)
  bundles.push('@huaqiu/hardware-engineering')
  writeJson(file, { dsh: { profile: { bundles } } })
  assert.throws(() => checkProfile(home), /separate DSH_HOME/)
  assert.deepEqual(JSON.parse(readFileSync(file)).dsh.profile.bundles, bundles)
})
