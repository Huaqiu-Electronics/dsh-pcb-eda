#!/usr/bin/env node
/** Run the local HQ Edge plugin catalog in the sibling Harness web profile. */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertHarness, assertPortAvailable, claimDevHome, devConfig, HARNESS_DIR, startWeb } from './utils/dev-web.mjs'
import { dshPlugins, pluginEntryInjects, repoRoot } from './utils/packages.mjs'

// HQ Edge consumes the catalog allowlist. Standalone DSH has no bridge to
// provide hqEdge, so mounting a plugin that requires it would block boot.
export function selectPlugins() {
  const plugins = []
  for (const pkg of dshPlugins()) {
    if (pluginEntryInjects(pkg).includes('hqEdge')) {
      console.log(`Skipping ${pkg.name} (requires hqEdge)`)
      continue
    }
    plugins.push(pkg)
  }
  return plugins
}

function pluginCommand(command, packages) {
  const args = ['dsh', 'plugin', '--profile', 'web', command, ...packages]
  const options = { cwd: HARNESS_DIR, stdio: 'inherit' }
  if (process.platform === 'win32') {
    execFileSync('pnpm.cmd', args.map(arg => `"${arg}"`), { ...options, shell: true })
  } else {
    execFileSync('pnpm', args, options)
  }
}

// Only retire links from this checkout. Preserve other installations and
// reject a mixed profile before adding a second copy of its plugin rows.
export function stalePlugins(profile, plugins) {
  const selected = new Set(plugins.map(pkg => pkg.name))
  const official = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']
  const stale = []
  const bundles = profile.dsh?.profile?.bundles ?? []
  if (bundles.includes('@huaqiu/hardware-engineering') || Object.hasOwn(profile.dependencies ?? {}, '@huaqiu/hardware-engineering')) {
    throw new Error('Workbench bundle found. Use a separate DSH_HOME for Edge Headless.')
  }
  for (const name of bundles) {
    if (official.includes(name) || selected.has(name)) continue
    const spec = profile.dependencies?.[name]
    if (spec?.startsWith('link:') && path.dirname(spec.slice(5)) === path.join(repoRoot, 'packages')) {
      stale.push(name)
    } else {
      throw new Error(`Unexpected bundle ${name}. Use a separate DSH_HOME for Edge Headless.`)
    }
  }
  // DSH activates only newly added dependencies. Re-add any existing local
  // links whose bundle was disabled in a previous profile.
  for (const pkg of plugins) {
    if (!bundles.includes(pkg.name) && profile.dependencies?.[pkg.name] === `link:${pkg.dir}`) {
      stale.push(pkg.name)
    }
  }
  return stale
}

async function main() {
  const config = devConfig('edge-headless')
  await assertPortAvailable(config.port)
  assertHarness()
  claimDevHome(config)
  process.env.DSH_HOME = config.home
  const file = path.join(process.env.DSH_HOME, 'profiles', 'web', 'package.json')
  const plugins = selectPlugins()
  const profile = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  const stale = stalePlugins(profile, plugins)
  console.log(`Using local dsh from: ${HARNESS_DIR}`)
  console.log(`Registering ${plugins.length} local plugins in ${path.dirname(file)}`)
  if (stale.length) pluginCommand('remove', stale)
  pluginCommand('add', plugins.map(pkg => pkg.dir))
  await startWeb(config.port, process.argv.includes('--no-open'))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
