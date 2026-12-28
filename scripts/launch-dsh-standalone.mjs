#!/usr/bin/env node
/**
 * Standalone Hardware Engineering dev loop (no HQ Edge, no desktop build).
 *
 * The desktop application is the release target, and its boot path is far too
 * slow to iterate on UI work. This launcher uses the *official* DSH web profile
 * instead: the product bundle is `link:`-ed into the profile, so the running
 * DSH loads this checkout's built `lib/` straight from `packages/*` — rebuild,
 * reload the page, done.
 *
 * What it does:
 *   1. Builds the product packages and the client-half packages linked into the
 *      profile (their `lib/` is what DSH loads).
 *   2. Resets the profile to the two official bundles plus
 *      `@huaqiu/hardware-engineering`, dropping every other `@huaqiu/*`
 *      dependency a previous `launch-dsh` run installed. Those child bundles
 *      insert the same row ids the product bundle inserts, so leaving them in
 *      place fails boot with duplicate-entry errors.
 *   3. `pnpm install` in the profile so the `link:` points at this checkout.
 *   4. Repoints the dsh *installation*'s copy of the bundle at this checkout —
 *      without this the boot composes the published bundle instead (see
 *      `pointInstallAnchorAtWorkspace`).
 *   5. Boots `dsh web` (default http://127.0.0.1:3080).
 *
 * Usage:
 *   pnpm launch-dsh:standalone            # build the product packages, then boot
 *   pnpm launch-dsh:standalone --no-build # boot the current lib/ as-is
 *   pnpm launch-dsh:standalone --all      # build every workspace package first
 *   pnpm launch-dsh:standalone --no-install
 *   pnpm launch-dsh:standalone --keep-install-anchor  # leave the pinned copy alone
 */

'use strict'

import { execSync, spawn } from 'node:child_process'
import { accessSync, existsSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = 3080
const PROFILE = 'web'
const PRODUCT_BUNDLE = '@huaqiu/hardware-engineering'
const SELECTION_BUNDLE = '@huaqiu/dsh-tool-ecad-selection'
/** Bundles every out-of-tree profile starts from, in template order. */
const OFFICIAL_BUNDLES = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']
/** Package directories whose `lib/` this loop rebuilds by default. */
const PRODUCT_PACKAGES = [
  'dsh-plugin-log', 'dsh-kicad', 'dsh-tool-part-search', 'kicad-plugin-utils',
  'dsh-hardware-design-workflow', 'dsh-kicad-schematic-generation',
  'dsh-tool-eda-module-search',
  'hardware-artifacts',
  'dsh-hardware-ui',
  'dsh-plugin-market',
  'hardware-engineering',
]
/**
 * Plugin packages whose client half this loop edits.
 *
 * Their rows come from the product bundle, but the *module* is resolved by
 * name: DSH's client-module service asks the profile tree for
 * `@huaqiu/<name>/package.json` and falls back to the tree that owns the
 * loader — the harness checkout, whose hoisted `node_modules` holds the
 * published copy. The panel then keeps running the last release no matter how
 * often `lib/` is rebuilt, so each package edited here is also pinned as a
 * profile dependency. A dependency is not a bundle row, so this adds no
 * duplicate entry ids.
 */
const PRODUCT_PLUGIN_LINKS = [
  'dsh-engineering-workbench', 'dsh-huaqiu-workbench-themes', 'dsh-plugin-market', 'dsh-kicad-schematic-review', 'dsh-kicad-pcb-review',
]
const pluginName = dir => JSON.parse(readFileSync(path.join(REPO_ROOT, 'packages', dir, 'package.json'), 'utf8')).name

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..')
const HARNESS_DIR = path.resolve(SCRIPT_DIR, '..', '..', 'deepseek-harness')
const BUNDLE_DIR = path.join(REPO_ROOT, 'packages', 'hardware-engineering')
const RENDERER_DIR = path.resolve(REPO_ROOT, '..', 'ecad-viewer', 'packages', 'ecad-renderer')

const args = new Set(process.argv.slice(2))
const withSelection = args.has('--ecad-selection')
const buildMode = args.has('--no-build') ? 'none' : args.has('--all') ? 'all' : 'product'
const doInstall = !args.has('--no-install')
const keepInstallAnchor = args.has('--keep-install-anchor')

/** Child environment for harness commands. */
function childEnv() {
  return { ...process.env }
}

function run(cmd, cmdArgs = [], cwd = REPO_ROOT) {
  const line = [cmd, ...cmdArgs].join(' ')
  console.log(`> ${line}`)
  execSync(line, { stdio: 'inherit', cwd, env: childEnv(), shell: true })
}

function dsh(cmdArgs) {
  run('pnpm', ['dsh', ...cmdArgs], HARNESS_DIR)
}

function prepareSelection() {
  const selectionDir = path.resolve(
    process.env.DSH_ECAD_SELECTION_DIR ||
      path.join(REPO_ROOT, '..', 'dsh-tool-catch', 'apps', 'dsh-tool-ecad-selection'),
  )
  const manifestPath = path.join(selectionDir, 'package.json')
  if (!existsSync(manifestPath)) {
    throw new Error(
      'ECAD Selection plugin not found. Set DSH_ECAD_SELECTION_DIR to its package directory: ' + selectionDir,
    )
  }

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (manifest.name !== SELECTION_BUNDLE) {
    throw new Error('Expected ' + SELECTION_BUNDLE + ' at DSH_ECAD_SELECTION_DIR, got ' + manifest.name)
  }

  if (buildMode === 'none') {
    const hostEntry = path.join(selectionDir, 'lib', 'index.js')
    const clientEntry = path.join(selectionDir, 'lib', 'client.js')
    if (!existsSync(hostEntry) || !existsSync(clientEntry)) {
      throw new Error('Build the ECAD Selection plugin before using --no-build: ' + selectionDir)
    }
    console.log('Using existing ECAD Selection build from: ' + selectionDir)
  } else {
    run('pnpm', ['--dir', selectionDir, 'run', 'build'])
  }

  return selectionDir
}

function prepareRenderer() {
  const manifestPath = path.join(RENDERER_DIR, 'package.json')
  if (!existsSync(manifestPath)) {
    throw new Error('ecad-viewer renderer checkout not found: ' + RENDERER_DIR)
  }

  const rendererBuild = path.join(RENDERER_DIR, 'dist', 'index.js')
  if (buildMode === 'none') {
    if (!existsSync(rendererBuild)) {
      throw new Error('Build ecad-renderer before using --no-build: ' + rendererBuild)
    }
    console.log('Using existing ecad-renderer build from: ' + rendererBuild)
  } else {
    run('node', ['scripts/build.js'], RENDERER_DIR)
  }

  if (!existsSync(rendererBuild)) {
    throw new Error('ecad-renderer build did not produce: ' + rendererBuild)
  }

  process.env.HQ_ECAD_RENDERER_BUILD = rendererBuild
}

/** Kill whatever listens on the web port; a stale server would serve old code. */
function killPort(port) {
  try {
    if (os.platform() === 'win32') {
      const output = execSync(`netstat -ano | findstr :${port}`, {
        encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'],
      })
      const pids = new Set()
      for (const line of output.split(/\r?\n/)) {
        if (!/LISTENING/i.test(line)) continue
        const parts = line.trim().split(/\s+/)
        const pid = parts[parts.length - 1]
        if (pid && /^\d+$/.test(pid) && pid !== '0') pids.add(pid)
      }
      for (const pid of pids) {
        try {
          execSync(`taskkill /F /PID ${pid}`, { stdio: 'ignore' })
          console.log(`Killed process ${pid} on port ${port}`)
        } catch { /* already gone */ }
      }
      return
    }
    const pids = execSync(`lsof -ti:${port}`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] })
      .trim().split(/\s+/).filter(Boolean)
    if (pids.length > 0) {
      execSync(`kill -9 ${pids.join(' ')}`, { stdio: 'ignore' })
      console.log(`Killed process(es) ${pids.join(', ')} on port ${port}`)
    }
  } catch { /* nothing listening */ }
}

function assertHarness() {
  const manifest = path.join(HARNESS_DIR, 'package.json')
  try {
    accessSync(manifest)
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'))
    if (typeof pkg?.scripts?.dsh !== 'string') throw new Error('no dsh script')
  } catch {
    console.error(
      `Local DeepSeek Harness not found at:\n  ${HARNESS_DIR}\n` +
      'Expected the harness repo as a sibling of dsh-pcb-eda and exposing `pnpm dsh <cmd>`.',
    )
    process.exit(1)
  }
}

function dshHome() {
  return process.env.DSH_HOME && process.env.DSH_HOME !== ''
    ? path.resolve(process.env.DSH_HOME)
    : path.join(os.homedir(), '.dsh')
}

function profileDir() {
  return path.join(dshHome(), 'profiles', PROFILE)
}

/** Seed an uninitialized profile exactly like DSH's own `initProfile`. */
function ensureProfile(dir) {
  mkdirSync(dir, { recursive: true })
  const manifest = path.join(dir, 'package.json')
  if (!existsSync(manifest)) {
    writeFileSync(manifest, JSON.stringify({
      name: `dsh-profile-${PROFILE}`,
      private: true,
      dependencies: {},
      dsh: { profile: { bundles: [...OFFICIAL_BUNDLES] } },
    }, undefined, 2) + '\n')
  }
  const patch = path.join(dir, 'cordis.patch.yml')
  if (!existsSync(patch)) {
    writeFileSync(patch, '# Your patch layer for this dsh profile, applied after every bundle layer.\n[]\n')
  }
  const workspace = path.join(dir, 'pnpm-workspace.yaml')
  if (!existsSync(workspace)) {
    writeFileSync(workspace, 'packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n')
  }
}

/**
 * Point the profile at exactly one Huaqiu bundle.
 *
 * A previous `launch-dsh` run adds every workspace plugin as its own bundle;
 * those layers duplicate the product bundle's row ids. Dropping them makes the
 * loop idempotent and bootable no matter what ran before.
 */
function selectProductBundle(dir, selectionDir) {
  const manifestPath = path.join(dir, 'package.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const drops = []
  const localBundles = new Map([[PRODUCT_BUNDLE, BUNDLE_DIR]])
  if (selectionDir !== undefined) {
    localBundles.set(SELECTION_BUNDLE, selectionDir)
  }

  const dependencies = { ...(manifest.dependencies ?? {}) }
  const kept = new Set([...localBundles.keys(), ...PRODUCT_PLUGIN_LINKS.map(pluginName)])
  for (const name of Object.keys(dependencies)) {
    if (name.startsWith('@huaqiu/') && !kept.has(name)) {
      delete dependencies[name]
      drops.push(name)
    }
  }
  for (const [name, directory] of localBundles) {
    dependencies[name] = `link:${directory}`
  }
  for (const name of PRODUCT_PLUGIN_LINKS) {
    dependencies[pluginName(name)] = `link:${path.join(REPO_ROOT, 'packages', name)}`
  }

  const previous = manifest.dsh?.profile?.bundles ?? []
  const bundles = previous.filter((name) => !name.startsWith('@huaqiu/'))
  for (const name of OFFICIAL_BUNDLES) if (!bundles.includes(name)) bundles.push(name)
  bundles.push(PRODUCT_BUNDLE)

  const next = {
    ...manifest,
    dependencies,
    dsh: { ...(manifest.dsh ?? {}), profile: { ...(manifest.dsh?.profile ?? {}), bundles } },
  }
  writeFileSync(manifestPath, JSON.stringify(next, undefined, 2) + '\n')

  if (drops.length > 0) {
    console.log(`Removed ${drops.length} standalone plugin link(s) superseded by ${PRODUCT_BUNDLE}:`)
    for (const name of drops) console.log(`  - ${name}`)
  }
  console.log(`Profile bundles: ${bundles.join(', ')}`)
}

function build() {
  if (buildMode === 'none') {
    console.log('Skipping build (--no-build).')
    return
  }
  if (buildMode === 'all') {
    run('pnpm', ['-r', '--workspace-concurrency=4', 'build'])
    return
  }
  // Product packages, plus the client-half packages pinned into the profile. A
  // link is not a build: those are resolved from this checkout, so skipping them
  // leaves the panel running whatever the last manual build left behind while
  // every other package is current — the code you edit then "does nothing".
  const built = [...new Set([...PRODUCT_PACKAGES, ...PRODUCT_PLUGIN_LINKS])]
  const filters = built.flatMap(name => ['--filter', `./packages/${name}`])
  run('pnpm', [...filters, 'build'])
}

/**
 * Point the dsh *installation* at this checkout's bundle.
 *
 * `resolveBundleDir` (packages/boot/app-boot/src/profile.ts) resolves a profile
 * bundle from the **installation anchor first** — the `package.json` of the
 * running `dsh` app — and only then from the profile directory. The harness
 * pins `@huaqiu/hardware-engineering` in `apps/cli/package.json` (the desktop
 * distribution check needs that pin), so the profile's `link:` never wins: the
 * boot composes the *published* bundle's `cordis.patch.yml` and loads the
 * published copy of every plugin row, complete with its own `node_modules`.
 *
 * That is the difference between "the panel looks right" and "the code you
 * edited is running": edits to a row, a route, or any host half were silently
 * discarded. Repointing the anchor at `packages/hardware-engineering` makes the
 * bundle patch and every row resolve inside the workspace instead, which is
 * what the rest of this launcher already assumes.
 *
 * The previous target is recorded so the pin can be put back — `pnpm install`
 * in the harness does it too. A harness without the pin is left untouched.
 */
function pointInstallAnchorAtWorkspace() {
  const anchorDir = path.join(HARNESS_DIR, 'apps', 'cli', 'node_modules', '@huaqiu')
  const anchor = path.join(anchorDir, 'hardware-engineering')
  if (!existsSync(anchor)) {
    console.log(`Install anchor: no ${anchor}; the profile link is authoritative.`)
    return
  }
  const previous = readlinkSync(anchor)
  const resolved = path.resolve(anchorDir, previous)
  if (resolved === BUNDLE_DIR) {
    console.log(`Install anchor: already this checkout (${anchor}).`)
    return
  }
  if (keepInstallAnchor) {
    console.warn(
      `Install anchor: leaving ${anchor} at\n  ${resolved}\n` +
      'The boot will load that copy, so edits in this checkout will NOT take effect.',
    )
    return
  }
  const recordPath = path.join(dshHome(), '.standalone-install-anchor.json')
  try {
    mkdirSync(path.dirname(recordPath), { recursive: true })
    writeFileSync(recordPath, JSON.stringify({ anchor, previous, replacedAt: new Date().toISOString() }, undefined, 2) + '\n')
  } catch { /* a missing record only costs one manual `pnpm install` */ }
  rmSync(anchor, { force: true })
  symlinkSync(BUNDLE_DIR, anchor, 'dir')
  console.log(`Install anchor: ${anchor}`)
  console.log(`  was ${resolved}`)
  console.log(`  now ${BUNDLE_DIR}`)
  console.log(`  (restore with \`pnpm install\` in ${HARNESS_DIR})`)
}

function main() {
  assertHarness()
  const dir = profileDir()
  console.log(`Using local dsh from: ${HARNESS_DIR}`)
  console.log(`Profile: ${dir}`)

  const selectionDir = withSelection ? prepareSelection() : undefined
  if (withSelection) {
    prepareRenderer()
  }
  build()

  ensureProfile(dir)
  selectProductBundle(dir, selectionDir)

  if (doInstall) {
    dsh(['plugin', '--profile', PROFILE, 'install'])
  }

  pointInstallAnchorAtWorkspace()

  const linked = path.join(dir, 'node_modules', '@huaqiu', 'hardware-engineering')
  if (!existsSync(linked)) {
    console.warn(
      `Warning: ${linked} is missing, so the bundle will not resolve.\n` +
      'Run the install step (drop --no-install) and try again.',
    )
  }

  console.log(`Freeing port ${PORT}…`)
  killPort(PORT)
  console.log('Starting dsh web…')
  const webArgs = args.has('--no-open') ? ['--no-open'] : []
  const child = spawn('pnpm', ['dsh', 'web', ...webArgs], {
    stdio: 'inherit', cwd: HARNESS_DIR, shell: true,
    env: childEnv(),
  })

  child.on('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal)
    else process.exit(code ?? 0)
  })
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => { if (!child.killed) child.kill(sig) })
  }
}

main()
