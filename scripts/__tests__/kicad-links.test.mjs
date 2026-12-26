import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { prepareKiCadLinks, retireBundleLink, selectKiCadPlugins } from '../utils/kicad-links.mjs'

const old = 'dsh-tool-kicad-schematic-gen'
const bundle = 'hardware-engineering'
const search = 'dsh-tool-eda-module-search'
const selection = 'dsh-tool-part-search'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'kicad-links-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const plugins = join(root, 'dev-plugins')
  const installed = join(root, 'runtime')
  const scope = join(plugins, '@huaqiu')
  mkdirSync(scope, { recursive: true })
  function plugin(rel, id = rel) {
    const dir = join(root, 'packages', rel)
    const name = '@huaqiu/' + rel
    const manifest = { name, type: 'module', main: './lib/index.js' }
    mkdirSync(join(dir, 'lib'), { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    writeFileSync(join(dir, 'lib/index.js'), 'export function apply() {}')
    writeFileSync(join(dir, 'cordis.patch.yml'), `- insert:\n    - id: ${id}\n      name: '${name}'\n`)
    return { name, dir, manifest }
  }
  const moduleSearch = plugin(search)
  writeFileSync(join(moduleSearch.dir, 'tsdown.config.mjs'), "export default { entry: ['./index.js'], fixedExtension: false }")
  writeFileSync(join(moduleSearch.dir, 'index.js'), 'export function apply() {}')
  const packages = [plugin(bundle, 'huaqiu-auth'), plugin('dsh-auth', 'huaqiu-auth'), moduleSearch, plugin(selection)]
  const prepare = () => prepareKiCadLinks(packages, root, installed, plugins)
  return { root, installed, scope, plugins, packages, plugin, prepare }
}

test('only the auth provider can claim huaqiu-auth and both replacements must exist', t => {
  const { packages, plugin } = fixture(t)
  assert.deepEqual(selectKiCadPlugins(packages).map(p => p.name), ['dsh-auth', search, selection].map(n => '@huaqiu/' + n))
  assert.throws(() => selectKiCadPlugins(packages.slice(0, -1)), /Missing replacement/)
  assert.throws(() => selectKiCadPlugins([...packages, plugin('duplicate', 'huaqiu-auth')]), /Duplicate KiCad/)
})

test('remove only a previous junction to this checkout, leaving its target intact', t => {
  const { root, scope, plugins, packages } = fixture(t)
  const dest = join(scope, bundle)
  symlinkSync(packages[0].dir, dest, 'junction')
  retireBundleLink(plugins, root)
  retireBundleLink(plugins, root)
  assert.equal(existsSync(dest), false)
  assert.ok(existsSync(join(packages[0].dir, 'package.json')))
  mkdirSync(dest)
  assert.throws(() => retireBundleLink(plugins, root), /unrelated path/)
})

test('refuse to overwrite unrelated plugins before changing any links', async t => {
  const { scope, prepare } = fixture(t)
  mkdirSync(join(scope, selection))
  await assert.rejects(prepare(), /unrelated path/)
})

test('KiCad packaging keeps client and host dependencies bundled independently', async t => {
  const { packages, plugin, prepare } = fixture(t)
  const market = plugin('dsh-plugin-market')
  packages.push(market)
  const deps = ['@huaqiu/dsh-sidebar-entry', '@huaqiu/dsh-plugin-utils', 'host-helper']
  for (const name of deps) {
    const dir = join(market.dir, 'node_modules', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, type: 'module', main: './index.js' }))
    writeFileSync(join(dir, 'index.js'), `export default '${name} bundled'`)
  }
  const dependencies = Object.fromEntries(deps.map(name => [name, '1.0.0']))
  writeFileSync(join(market.dir, 'package.json'), JSON.stringify({ ...market.manifest, dependencies }))
  writeFileSync(join(market.dir, 'tsdown.config.mjs'), `export default [
    { entry: ['./index.js'], fixedExtension: false, deps: { alwaysBundle: ['host-helper'] } },
    { entry: ['./client.js'], platform: 'browser', format: 'cjs', clean: false,
      outputOptions: { entryFileNames: 'client.js' },
      deps: { alwaysBundle: ['@huaqiu/dsh-sidebar-entry'] } },
  ]`)
  writeFileSync(join(market.dir, 'index.js'), `
    import helper from 'host-helper'
    import utils from '@huaqiu/dsh-plugin-utils'
    export const value = [helper, utils]`)
  writeFileSync(join(market.dir, 'client.js'), `
    import sidebar from '@huaqiu/dsh-sidebar-entry'
    window.label = sidebar`)

  const lib = join(await prepare(), 'dsh-plugin-market', 'lib')
  const client = readFileSync(join(lib, 'client.js'), 'utf8')
  assert.doesNotMatch(client, /require\(["']@huaqiu\/dsh-sidebar-entry["']\)/)
  assert.match(client, /dsh-sidebar-entry bundled/)
  const host = await import(pathToFileURL(join(lib, 'index.js')))
  assert.deepEqual(host.value, ['host-helper bundled', '@huaqiu/dsh-plugin-utils bundled'])
})

test('a legacy runtime gets an inert override, a newer runtime gets none', async t => {
  const { installed, prepare } = fixture(t)
  const dir = join(installed, 'dsh-plugins', '@huaqiu', old)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), '{}')
  const stage = await prepare()
  assert.equal(existsSync(join(stage, bundle)), false)
  assert.equal((await prepare()), stage)
  const manifest = JSON.parse(readFileSync(join(stage, old, 'package.json'), 'utf8'))
  assert.equal(manifest.name, '@huaqiu/' + old)
  const mask = await import(pathToFileURL(join(stage, old, manifest.main)))
  assert.equal(mask.apply(), undefined)
  assert.equal(readFileSync(join(dir, 'package.json'), 'utf8'), '{}')
  rmSync(join(dir, 'package.json'))
  assert.equal(existsSync(join(await prepare(), old)), false)
})

test('migration retires old selection junctions and masks a built-in duplicate', async t => {
  const { root, installed, scope, prepare } = fixture(t)
  const oldName = 'dsh-tool-kicad-part-selection'
  const oldSource = join(root, 'packages', oldName)
  mkdirSync(oldSource)
  const stage = await prepare()
  const active = join(scope, oldName)
  symlinkSync(oldSource, active, 'junction')
  symlinkSync(oldSource, join(stage, oldName), 'junction')
  await prepare()
  assert.ok(existsSync(oldSource))
  assert.ok(!existsSync(active))
  assert.ok(!existsSync(join(stage, oldName)))
  const builtin = join(installed, 'dsh-plugins', '@huaqiu', oldName)
  mkdirSync(builtin, { recursive: true })
  writeFileSync(join(builtin, 'package.json'), '{}')
  const masked = join(await prepare(), oldName)
  assert.equal(JSON.parse(readFileSync(join(masked, 'package.json'), 'utf8')).name, '@huaqiu/' + oldName)
  assert.match(readFileSync(join(masked, 'cordis.patch.yml'), 'utf8'), /kicad-legacy-selection-disabled/)
  assert.equal(readFileSync(join(builtin, 'package.json'), 'utf8'), '{}')
})
