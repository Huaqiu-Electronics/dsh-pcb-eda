import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { assertPortAvailable, claimDevHome, devConfig, webArgs } from '../utils/dev-web.mjs'
import { repoRoot } from '../utils/packages.mjs'

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-dev-web-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('launchers use distinct DSH homes and explicit loopback ports by default', t => {
  const userHome = scratch(t)
  const workbench = devConfig('workbench', {}, userHome)
  const edge = devConfig('edge-headless', {}, userHome)
  assert.equal(workbench.home, join(userHome, '.dsh-workbench'))
  assert.equal(edge.home, join(userHome, '.dsh-edge-headless'))
  assert.equal(workbench.port, 3080)
  assert.equal(edge.port, 3081)
  assert.deepEqual(webArgs(workbench.port, false), ['dsh', 'web', '--host', '127.0.0.1', '--port', '3080'])
  assert.deepEqual(webArgs(edge.port, true), ['dsh', 'web', '--host', '127.0.0.1', '--port', '3081', '--no-open'])
  claimDevHome(workbench)
  claimDevHome(edge)
  assert.throws(() => devConfig('edge-headless', { DSH_HOME: workbench.home }, userHome), /separate DSH_HOME/)
  assert.throws(() => devConfig('workbench', { DSH_HOME: edge.home }, userHome), /separate DSH_HOME/)
})

test('valid overrides work but a custom home cannot be reused by the other mode', t => {
  const userHome = scratch(t)
  const home = join(userHome, 'custom')
  const config = devConfig('edge-headless', { DSH_HOME: home, DSH_PORT: '4123' }, userHome)
  assert.equal(config.port, 4123)
  assert.equal(config.home, home)
  claimDevHome(config)
  claimDevHome(config)
  assert.throws(() => claimDevHome(devConfig('workbench', { DSH_HOME: home }, userHome)), /separate DSH_HOME/)
  for (const DSH_PORT of ['0', '-1', 'abc', '1.5', '65536']) {
    assert.throws(() => devConfig('workbench', { DSH_PORT }, userHome), /DSH_PORT/)
  }
})

test('existing profiles from old launchers are rejected without changing their files', t => {
  const root = scratch(t)
  for (const [mode, bundle] of [
    ['edge-headless', '@huaqiu/hardware-engineering'],
    ['workbench', '@huaqiu/dsh-kicad'],
  ]) {
    const home = join(root, mode)
    const dir = join(home, 'profiles', 'web')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'package.json')
    const original = JSON.stringify({ dependencies: { [bundle]: 'link:local' }, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', bundle] } } })
    writeFileSync(file, original)
    assert.throws(() => claimDevHome({ home, mode }), /separate DSH_HOME/)
    assert.equal(readFileSync(file, 'utf8'), original)
    assert.equal(existsSync(join(home, '.dsh-pcb-eda-dev-mode')), false)
  }
})

test('occupied port is reported by both launchers before touching the profile; listener survives', async t => {
  const server = createServer(socket => socket.end('alive'))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const { port } = server.address()
  await assert.rejects(assertPortAvailable(port), /EADDRINUSE.*DSH_PORT/)
  const root = scratch(t)
  for (const script of ['dev-workbench.mjs', 'dev-edge-headless.mjs']) {
    const home = join(root, script)
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [join(repoRoot, 'scripts', script), '--no-build', '--no-open'], {
        env: { ...process.env, DSH_HOME: home, DSH_PORT: String(port) },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let output = ''
      child.stdout.on('data', chunk => output += chunk)
      child.stderr.on('data', chunk => output += chunk)
      child.on('error', reject)
      child.on('close', code => resolve({ code, output }))
    })
    assert.equal(result.code, 1)
    assert.match(result.output, /EADDRINUSE.*DSH_PORT/)
    assert.equal(existsSync(home), false)
    assert.equal(server.listening, true)
  }
})
