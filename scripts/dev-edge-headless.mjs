#!/usr/bin/env node
/**
 * Run the HQ Edge supervisor with a fresh plugin root. The release manifest
 * identifies the runtime archives. HQ Edge packages the companion plugin
 * catalog plus its own source pins, then applies host filtering at boot.
 */
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { dshPlugins, INTERNAL_DSH_PLUGIN_NAMES, pluginEntryInjects, repoRoot } from './utils/packages.mjs'
import { validateEdgeHeadlessManifest, validateReleaseManifest } from './utils/manifest-validation.mjs'

const readJson = file => JSON.parse(readFileSync(file, 'utf8'))
const link = (source, dest) => symlinkSync(source, dest, process.platform === 'win32' ? 'junction' : 'dir')

export function readEdgeCatalog(dir) {
  const runtime = readJson(path.join(dir, 'edge-headless-release-manifest.json'))
  const catalog = readJson(path.join(dir, 'plugins-release-manifest.json'))
  const failures = validateEdgeHeadlessManifest(runtime)
  if (runtime.manifestPackageVersion !== catalog.manifestPackageVersion) {
    throw new Error('Edge Headless and plugin manifests must come from the same release package')
  }
  failures.push(...validateReleaseManifest(catalog, {
    dshPlugins: dshPlugins(),
    internalPluginNames: INTERNAL_DSH_PLUGIN_NAMES,
    pluginEntryInjects,
  }))
  if (failures.length) throw new Error(failures.join('\n'))
  return catalog.plugins
}

// The HQ Edge development generator links workspace packages only. Fill its
// external entries from the distribution, checking each pin independently.
export function completePluginRoot(root, installed, catalog, build) {
  const file = path.join(root, 'manifest.json')
  const manifest = readJson(file)
  const expected = { ...catalog, ...build.plugins }
  if (Object.keys(manifest.plugins).some(name => !Object.hasOwn(expected, name))) {
    throw new Error('Generated plugin root differs from the HQ Edge bundle')
  }
  mkdirSync(path.join(root, '@huaqiu'), { recursive: true })
  for (const [name, spec] of Object.entries(expected)) {
    if (!/^(?:@huaqiu\/)?[a-z0-9][a-z0-9.-]*$/.test(name)) throw new Error(`Invalid plugin name: ${name}`)
    if (Object.hasOwn(manifest.plugins, name)) continue
    const base = name.split('/').at(-1)
    const source = path.join(installed, '@huaqiu', base)
    if (!existsSync(path.join(source, 'package.json'))) {
      throw new Error(`Missing ${name}@${spec.version} in ${source}. Rebuild the HQ Edge distribution.`)
    }
    const pkg = readJson(path.join(source, 'package.json'))
    if (pkg.name !== name || pkg.version !== spec.version) {
      throw new Error(`Expected ${name}@${spec.version} in ${source}, found ${pkg.name}@${pkg.version}`)
    }
    link(source, path.join(root, ...name.split('/')))
    const targetHosts = spec.hosts?.includes('all') ? undefined : spec.hosts ?? spec.targetHosts
    manifest.plugins[name] = { version: pkg.version, targetHosts }
  }
  writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n')

  // Preserve local dependency links. The distribution supplies the rest of
  // the runtime closure, including transitive dependencies of external tools.
  const deps = path.join(root, '@huaqiu', 'node_modules')
  const packaged = path.join(installed, '@huaqiu', 'node_modules')
  mkdirSync(deps, { recursive: true })
  for (const name of readdirSync(packaged)) {
    const dest = path.join(deps, name)
    if (!existsSync(dest)) link(path.join(packaged, name), dest)
  }
  for (const name of Object.keys(build.deps)) {
    if (!existsSync(path.join(deps, name, 'package.json'))) {
      throw new Error(`Missing HQ Edge runtime dependency: ${name}`)
    }
  }
}

// A profile bundle is applied before the supervisor's overlay. Reject a
// shared Workbench or legacy profile before HQ Edge writes to it.
export function checkProfile(home) {
  const file = path.join(home, 'profiles', 'web', 'package.json')
  if (!existsSync(file)) return
  const bundles = readJson(file).dsh?.profile?.bundles ?? []
  const official = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']
  const patch = path.join(path.dirname(file), 'cordis.patch.yml')
  const hasInserts = existsSync(patch) && /^\s*(?:-\s*)?insert\s*:/m.test(readFileSync(patch, 'utf8'))
  if (hasInserts || bundles.some(name => !official.includes(name))) {
    throw new Error(`Extra plugins in ${path.dirname(file)}. Use a separate DSH_HOME for Edge Headless.`)
  }
}

async function main() {
  const host = process.env.HQ_TARGET_HOST || 'generic'
  if (!['generic', 'kicad', 'hq-eda'].includes(host)) throw new Error(`Unknown HQ_TARGET_HOST: ${host}`)
  const home = path.resolve(process.env.DSH_HOME || path.join(homedir(), '.dsh-edge-headless', host))
  checkProfile(home)
  const edge = path.resolve(process.env.HQ_EDGE_ROOT || path.join(repoRoot, '..', 'hq-edge'))
  const dist = path.resolve(process.env.HQ_EDGE_DIST || path.join(edge, 'dist', 'edge-headless'))
  const server = path.join(dist, 'bin', 'hq-edge-server.cjs')
  if (!existsSync(server)) throw new Error(`Missing ${server}. Build HQ Edge with pnpm dist:edge-headless first.`)

  const manifests = path.join(repoRoot, 'release-manifest')
  const catalog = readEdgeCatalog(manifests)
  const build = readJson(path.join(edge, 'config', 'hq-edge-build-manifest.json'))
  const root = mkdtempSync(path.join(tmpdir(), 'dsh-edge-headless-'))
  try {
    execFileSync(process.execPath, [
      '--import', 'tsx/esm', 'scripts/dev/dsh-plugins-root.ts',
      '--dsh-pcb-eda', repoRoot, '--manifest-dir', manifests, '--out', root,
    ], { cwd: edge, stdio: 'inherit' })
    completePluginRoot(root, path.join(dist, 'dsh-plugins'), catalog, build)

    const env = {
      ...process.env,
      HQ_TARGET_HOST: host,
      DSH_HOME: home,
      DSH_ENABLED: 'true',
      DSH_ARGS: '--profile web',
      DSH_PATCH: path.join(root, 'edge-bridge', 'overlay.yml'),
      DSH_PLUGINS_DIR: path.join(root, 'no-overrides'),
      DSH_PORT: process.env.DSH_PORT || '3080',
    }
    console.log(`Prepared ${Object.keys(catalog).length + Object.keys(build.plugins).length} plugins before host filtering.`)
    console.log(`Launching HQ Edge for ${host} with DSH_HOME=${env.DSH_HOME}`)
    const child = spawn(process.execPath, [server], { cwd: dist, env, stdio: 'inherit' })
    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.once(signal, () => child.kill(signal))
    }
    process.exitCode = await new Promise((resolve, reject) => {
      child.on('error', reject)
      child.on('exit', code => resolve(code ?? 1))
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
