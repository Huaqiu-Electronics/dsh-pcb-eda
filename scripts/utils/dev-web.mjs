import { spawn } from 'node:child_process'
import { accessSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { CATALOG_PLUGIN_NAMES, repoRoot } from './packages.mjs'

export const HARNESS_DIR = path.resolve(repoRoot, '..', 'deepseek-harness')
const DEV_MODES = {
  workbench: { home: '.dsh-workbench', port: 3080 },
  'edge-headless': { home: '.dsh-edge-headless', port: 3081 },
}
const PRODUCT_BUNDLE = '@huaqiu/hardware-engineering'
const HOST = '127.0.0.1'

export function devConfig(mode, env = process.env, userHome = os.homedir()) {
  const defaults = DEV_MODES[mode]
  const home = path.resolve(env.DSH_HOME?.trim() || path.join(userHome, defaults.home))
  const rawPort = env.DSH_PORT?.trim() || String(defaults.port)
  const port = Number(rawPort)
  if (!/^\d+$/.test(rawPort) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('DSH_PORT must be an integer between 1 and 65535.')
  }
  for (const [otherMode, other] of Object.entries(DEV_MODES)) {
    if (otherMode !== mode && home === path.resolve(userHome, other.home)) {
      throw new Error(`DSH_HOME belongs to ${otherMode}. Use a separate DSH_HOME for ${mode}.`)
    }
  }
  return { home, port, mode }
}

// Reject the other mode before either launcher can rewrite its profile.
// The marker also protects a custom home before its first profile is created.
export function claimDevHome({ home, mode }) {
  const file = path.join(home, 'profiles', 'web', 'package.json')
  if (existsSync(file)) {
    const manifest = JSON.parse(readFileSync(file, 'utf8'))
    const bundles = manifest.dsh?.profile?.bundles ?? []
    const isWorkbench = bundles.includes(PRODUCT_BUNDLE) || Object.hasOwn(manifest.dependencies ?? {}, PRODUCT_BUNDLE)
    const isEdge = bundles.some(name => CATALOG_PLUGIN_NAMES.includes(name)) ||
      (!isWorkbench && Object.keys(manifest.dependencies ?? {}).some(name => CATALOG_PLUGIN_NAMES.includes(name)))
    if ((mode === 'edge-headless' && isWorkbench) || (mode === 'workbench' && isEdge)) {
      throw new Error(`Incompatible web profile in ${home}. Use a separate DSH_HOME for ${mode}.`)
    }
  }
  mkdirSync(home, { recursive: true })
  const marker = path.join(home, '.dsh-pcb-eda-dev-mode')
  try {
    writeFileSync(marker, mode + '\n', { flag: 'wx' })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    if (readFileSync(marker, 'utf8').trim() !== mode) {
      throw new Error(`DSH_HOME ${home} is already assigned to another dev mode. Use a separate DSH_HOME for ${mode}.`)
    }
  }
}

// Probe only the address DSH will bind. Never terminate an existing listener.
export function assertPortAvailable(port) {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', error => {
      reject(new Error(`Cannot listen on ${HOST}:${port}: ${error.code || error.message}. Stop the existing server yourself or set DSH_PORT to a free port.`))
    })
    server.listen({ host: HOST, port, exclusive: true }, () => {
      server.close(error => error ? reject(error) : resolve())
    })
  })
}

export function webArgs(port, noOpen) {
  const args = ['dsh', 'web', '--host', HOST, '--port', String(port)]
  if (noOpen) args.push('--no-open')
  return args
}

export function assertHarness() {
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

export async function startWeb(port, noOpen) {
  await assertPortAvailable(port)
  console.log(`Starting dsh web on http://${HOST}:${port}…`)
  const args = webArgs(port, noOpen)
  const child = spawn('pnpm', args, {
    stdio: 'inherit', cwd: HARNESS_DIR, shell: process.platform === 'win32',
  })

  child.on('error', error => {
    console.error(error.message)
    process.exitCode = 1
  })
  child.on('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal)
    else process.exit(code ?? 0)
  })
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => { if (!child.killed) child.kill(sig) })
  }
}
