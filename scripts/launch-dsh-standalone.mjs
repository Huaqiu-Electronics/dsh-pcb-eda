#!/usr/bin/env node
/**
 * Standalone Hardware Engineering dev loop without a desktop build.
 *
 * The desktop application is the release target, and its boot path is far too
 * slow to iterate on UI work. This launcher uses the *official* DSH web profile
 * instead: the product bundle is `link:`-ed into the profile. Selection mode
 * also links the local selection plugin and builds both preview packages.
 *
 * What it does:
 *   1. Builds the product packages (their `lib/` is what DSH loads).
 *   2. Resets the profile to the two official bundles plus
 *      `@huaqiu/hardware-engineering` and the enabled development bundles,
 *      dropping redundant `@huaqiu/*` dependencies. Those child bundles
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
 *   pnpm launch-dsh:standalone --ecad-selection # use the plugin package at DSH_ECAD_SELECTION_DIR
 *   pnpm launch-dsh:standalone --no-install
 *   pnpm launch-dsh:standalone --keep-install-anchor  # leave the pinned copy alone
 *   pnpm launch-dsh:standalone --no-open # reuse an existing browser tab
 */

'use strict'

import { execSync, spawn } from 'node:child_process'
import { accessSync, existsSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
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
  'hardware-artifacts',
  'dsh-hardware-ui',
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
const PRODUCT_PLUGIN_LINKS = ['dsh-engineering-workbench']

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..')
const HARNESS_DIR = path.resolve(SCRIPT_DIR, '..', '..', 'deepseek-harness')
const BUNDLE_DIR = path.join(REPO_ROOT, 'packages', 'hardware-engineering')
const RENDERER_DIR = path.resolve(REPO_ROOT, '..', 'ecad-viewer', 'packages', 'ecad-renderer')
const SELECTION_PREVIEWS = new Map([
  ['@huaqiu/dsh-engineering-workbench', path.join(REPO_ROOT, 'packages', 'dsh-engineering-workbench')],
  ['@huaqiu/dsh-hardware-ui', path.join(REPO_ROOT, 'packages', 'dsh-hardware-ui')],
])

const args = new Set(process.argv.slice(2))
const buildMode = args.has('--no-build') ? 'none' : args.has('--all') ? 'all' : 'product'
const doInstall = !args.has('--no-install')
const keepInstallAnchor = args.has('--keep-install-anchor')
const withSelection = args.has('--ecad-selection')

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
 * Use the product bundle and any explicitly enabled local development bundle.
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

  // An installed DSH package can take precedence over a product bundle's
  // transitive workspace link. Pin both previews as direct profile dependencies.
  const localDependencies = new Map(localBundles)
  for (const name of PRODUCT_PLUGIN_LINKS) {
    localDependencies.set(`@huaqiu/${name}`, path.join(REPO_ROOT, 'packages', name))
  }
  if (withSelection) {
    for (const [name, dir] of SELECTION_PREVIEWS) {
      localDependencies.set(name, dir)
    }
  }
  const dependencies = { ...(manifest.dependencies ?? {}) }
  for (const name of Object.keys(dependencies)) {
    if (name.startsWith('@huaqiu/') && !localDependencies.has(name)) {
      delete dependencies[name]
      drops.push(name)
    }
  }
  for (const [name, dir] of localDependencies) {
    dependencies[name] = `link:${dir}`
  }

  const previous = manifest.dsh?.profile?.bundles ?? []
  const bundles = previous.filter((name) => !name.startsWith('@huaqiu/'))
  for (const name of OFFICIAL_BUNDLES) {
    if (!bundles.includes(name)) {
      bundles.push(name)
    }
  }
  bundles.push(...localBundles.keys())

  const next = {
    ...manifest,
    dependencies,
    dsh: { ...(manifest.dsh ?? {}), profile: { ...(manifest.dsh?.profile ?? {}), bundles } },
  }
  writeFileSync(manifestPath, JSON.stringify(next, undefined, 2) + '\n')

  if (drops.length > 0) {
    console.log(`Removed ${drops.length} standalone plugin link(s) superseded by ${PRODUCT_BUNDLE}:`)
    for (const name of drops) {
      console.log(`  - ${name}`)
    }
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
  // Product packages only: everything else already ships a built lib/, and the
  // three below are the ones this loop actually edits.
  const packages = withSelection
    ? [...PRODUCT_PACKAGES, 'dsh-engineering-workbench', 'dsh-tool-symbol-footprint']
    : PRODUCT_PACKAGES
  const filters = packages.flatMap(name => ['--filter', `./packages/${name}`])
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

function prepareRenderer() {
  const rendererEntry = process.env.HQ_ECAD_RENDERER_BUILD
    ? path.resolve(process.env.HQ_ECAD_RENDERER_BUILD)
    : path.join(RENDERER_DIR, 'dist', 'index.js')
  if (buildMode !== 'none' && !process.env.HQ_ECAD_RENDERER_BUILD) {
    run('node', ['./scripts/build.js'], RENDERER_DIR)
  }
  if (!existsSync(rendererEntry)) {
    throw new Error('Built ECAD renderer not found at: ' + rendererEntry)
  }
  process.env.HQ_ECAD_RENDERER_BUILD = rendererEntry
  console.log('Local ECAD renderer: ' + rendererEntry)
}

function prepareSelection() {
  if (!withSelection) {
    return undefined
  }
  const configured = process.env.DSH_ECAD_SELECTION_DIR
  if (!configured) {
    throw new Error('Set DSH_ECAD_SELECTION_DIR to the local dsh-tool-ecad-selection package directory.')
  }
  const dir = path.resolve(configured)
  const manifest = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))
  if (manifest.name !== SELECTION_BUNDLE) {
    throw new Error('DSH_ECAD_SELECTION_DIR must point at the ' + SELECTION_BUNDLE + ' package directory.')
  }
  if (buildMode !== 'none') {
    run('pnpm', ['build'], dir)
  }
  for (const entry of ['lib/index.js', 'lib/client.js']) {
    if (!existsSync(path.join(dir, entry))) {
      throw new Error('Build the local ECAD selection plugin before using --no-build: ' + dir)
    }
  }
  return dir
}

function main() {
  assertHarness()
  const dir = profileDir()
  console.log(`Using local dsh from: ${HARNESS_DIR}`)
  console.log(`Profile: ${dir}`)

  const selectionDir = prepareSelection()
  if (selectionDir !== undefined) {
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

  if (withSelection) {
    const expectedLinks = new Map([[PRODUCT_BUNDLE, BUNDLE_DIR], ...SELECTION_PREVIEWS])
    if (selectionDir !== undefined) {
      expectedLinks.set(SELECTION_BUNDLE, selectionDir)
    }
    for (const [name, source] of expectedLinks) {
      const entry = path.join(dir, 'node_modules', name, 'package.json')
      const expected = realpathSync(path.join(source, 'package.json'))
      if (!existsSync(entry) || realpathSync(entry) !== expected) {
        throw new Error('Local DSH package link is missing or outdated: ' + name + '. Run without --no-install.')
      }
      console.log('Local DSH package: ' + name + ' -> ' + path.dirname(expected))
    }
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
