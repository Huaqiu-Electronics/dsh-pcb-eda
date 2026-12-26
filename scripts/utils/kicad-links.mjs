import {
  cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync,
  symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs'
import path from 'node:path'

const bundle = '@huaqiu/hardware-engineering'
const legacy = '@huaqiu/dsh-tool-kicad-schematic-gen'
const retiredSelection = 'dsh-tool-kicad-part-selection'
const split = ['@huaqiu/dsh-tool-eda-module-search', '@huaqiu/dsh-tool-part-search']

// HQ Edge only reads the first insert row of a package patch. A composition
// bundle would be assigned its first child's id, shadowing the real provider.
export function selectKiCadPlugins(packages) {
  const selected = packages.filter(p => p.name !== bundle && p.name !== legacy && p.name !== '@huaqiu/' + retiredSelection &&
    existsSync(path.join(p.dir, 'cordis.patch.yml')))
  const ids = new Map()
  for (const pkg of selected) {
    if (!/^@huaqiu\/[a-z0-9][a-z0-9.-]*$/.test(pkg.name)) throw new Error(`Unexpected KiCad package: ${pkg.name}`)
    const patch = readFileSync(path.join(pkg.dir, 'cordis.patch.yml'), 'utf8')
    const entries = [...patch.matchAll(/^ +-[ \t]+id:[ \t]*['"]?([^'"\s#]+)/gm)]
    if (entries.length !== 1) throw new Error(`${pkg.name}: expected one KiCad plugin entry`)
    const id = entries[0][1]
    if (ids.has(id)) throw new Error(`Duplicate KiCad plugin id ${id}: ${ids.get(id)}, ${pkg.name}`)
    ids.set(id, pkg.name)
    if (!pkg.manifest.main || !existsSync(path.join(pkg.dir, pkg.manifest.main))) {
      throw new Error(`Missing build for ${pkg.name}. Run pnpm -r build before linking.`)
    }
  }
  for (const name of split) {
    if (!selected.some(pkg => pkg.name === name)) throw new Error(`Missing replacement plugin: ${name}`)
  }
  return selected
}

// Edge merges by npm name. Omitting the old package reactivates the built-in
// version. A local inert entry shadows only that version until CLI unlink.
function maskLegacy(dir, name = legacy, id = 'kicad-legacy-schematic-disabled') {
  mkdirSync(path.join(dir, 'lib'), { recursive: true })
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name, version: '0.0.0-local-disabled', private: true,
    type: 'module', main: './lib/index.js',
  }) + '\n')
  writeFileSync(path.join(dir, 'cordis.patch.yml'),
    `- insert:\n    - id: ${id}\n      name: '${name}'\n`)
  writeFileSync(path.join(dir, 'lib/index.js'), 'export function apply() {}\n')
}

// The installed runtime copies lib/ but skips node_modules. Include missing
// dependencies only in the local KiCad build, preserving desktop packaging.
const bundleDeps = new Map([
  ['@huaqiu/dsh-tool-eda-module-search', ['fflate']],
  ['@huaqiu/hardware-artifacts', ['fflate', /^@huaqiu\/dsh-plugin-utils(?:\/|$)/]],
  ['@huaqiu/dsh-plugin-market', [/^@huaqiu\/dsh-plugin-utils(?:\/|$)/]],
])

async function buildForKiCad(pkg, dest, alwaysBundle) {
  const { build } = await import('tsdown')
  mkdirSync(dest, { recursive: true })
  for (const file of ['package.json', 'cordis.patch.yml', 'skills']) {
    const source = path.join(pkg.dir, file)
    if (existsSync(source)) cpSync(source, path.join(dest, file), { recursive: true })
  }
  await build({
    cwd: pkg.dir, outDir: path.join(dest, 'lib'), dts: false,
    // Inline deps.alwaysBundle replaces arrays across *all* outputs. Keep
    // browser rules intact and extend each Node entry's existing rules.
    plugins: [{
      name: 'kicad-host-dependencies',
      tsdownConfig(config) {
        if (config.platform === 'browser') return
        const existing = config.deps?.alwaysBundle ?? []
        return { deps: { alwaysBundle: [existing, alwaysBundle].flat() } }
      },
    }],
  })
  if (!existsSync(path.join(dest, pkg.manifest.main))) throw new Error(`Missing KiCad entry: ${pkg.name}`)
}

function checkLink(file, ...targets) {
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return false
  if (stat.isSymbolicLink()) {
    const dest = path.resolve(path.dirname(file), readlinkSync(file))
    if (targets.some(target => !path.relative(target, dest))) return true
  }
  throw new Error(`Refusing to replace unrelated path: ${file}`)
}

export function retireBundleLink(pluginsDir, repoRoot) {
  const file = path.join(pluginsDir, bundle)
  if (checkLink(file, path.join(repoRoot, 'packages/hardware-engineering'))) unlinkSync(file)
}

export async function prepareKiCadLinks(packages, repoRoot, installRoot, pluginsDir) {
  const selected = selectKiCadPlugins(packages)
  const mask = existsSync(path.join(installRoot, 'dsh-plugins', legacy, 'package.json'))
  const cache = path.join(repoRoot, 'dist', 'kicad-links')
  const oldSelection = '@huaqiu/' + retiredSelection
  const maskSelection = existsSync(path.join(installRoot, 'dsh-plugins', oldSelection, 'package.json'))
  const stages = ['split', 'native', 'split-merged', 'native-merged']
  const stage = path.join(cache, (mask ? 'split' : 'native') + (maskSelection ? '-merged' : ''))
  const expected = new Map(selected.map(pkg => [pkg.name.split('/')[1], pkg.dir]))
  if (mask) expected.set(legacy.split('/')[1], path.join(repoRoot, 'packages', legacy.split('/')[1]))
  const oldSource = path.join(repoRoot, 'packages', retiredSelection)
  if (maskSelection) expected.set(retiredSelection, oldSource)
  checkLink(path.join(pluginsDir, bundle), path.join(repoRoot, 'packages/hardware-engineering'))
  for (const [name, source] of expected) {
    checkLink(path.join(pluginsDir, '@huaqiu', name), source, ...stages.map(dir => path.join(cache, dir, name)))
  }
  // Only retire links owned by this checkout, including dangling junctions.
  const previous = path.join(pluginsDir, oldSelection)
  const linked = checkLink(previous, oldSource, ...stages.map(dir => path.join(cache, dir, retiredSelection)))
  const stale = path.join(stage, retiredSelection)
  if (!maskSelection && checkLink(stale, oldSource)) unlinkSync(stale)
  mkdirSync(stage, { recursive: true })
  for (const entry of readdirSync(stage, { withFileTypes: true })) {
    if (!expected.has(entry.name) || (entry.isSymbolicLink() &&
      (bundleDeps.has('@huaqiu/' + entry.name) || entry.name === legacy.split('/')[1] || entry.name === retiredSelection))) {
      throw new Error(`Unexpected entry in KiCad staging directory: ${path.join(stage, entry.name)}`)
    }
  }
  for (const pkg of selected) {
    const dest = path.join(stage, pkg.name.split('/')[1])
    const deps = bundleDeps.get(pkg.name)
    if (deps) {
      await buildForKiCad(pkg, dest, deps)
    } else if (!checkLink(dest, pkg.dir)) {
      symlinkSync(pkg.dir, dest, process.platform === 'win32' ? 'junction' : 'dir')
    }
  }
  if (mask) {
    maskLegacy(path.join(stage, legacy.split('/')[1]))
    console.log('KiCad: masking the installed legacy schematic generator until unlink.')
  }
  if (maskSelection) {
    maskLegacy(stale, oldSelection, 'kicad-legacy-selection-disabled')
  }
  if (linked) unlinkSync(previous)
  return stage
}
