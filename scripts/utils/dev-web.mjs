import { execSync, spawn } from 'node:child_process'
import { accessSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { repoRoot } from './packages.mjs'

export const HARNESS_DIR = path.resolve(repoRoot, '..', 'deepseek-harness')
const PORT = 3080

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

export function startWeb(noOpen) {
  console.log(`Freeing port ${PORT}…`)
  killPort(PORT)
  console.log('Starting dsh web…')
  const args = ['dsh', 'web']
  if (noOpen) args.push('--no-open')
  const child = spawn('pnpm', args, {
    stdio: 'inherit', cwd: HARNESS_DIR, shell: process.platform === 'win32',
  })

  child.on('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal)
    else process.exit(code ?? 0)
  })
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => { if (!child.killed) child.kill(sig) })
  }
}
