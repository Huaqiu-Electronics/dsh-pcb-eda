/**
 * KiCad Python runtime consumption (bundled-kicad-python-ipc-runtime §5, §6, §7).
 *
 *   desktop capability record -> typed, read-only runtime -> child environment
 *
 * These assertions are pure: no Python, no KiCad, no PATH lookup. They pin the
 * two properties the migration depends on — the plugin *only reads* what Desktop
 * registered, and it never invents IPC socket or token values.
 */
import { afterEach, describe, expect, it } from 'vitest'

import { resolveKicadConfig } from '../src/config.js'
import {
  KICAD_PYTHON_ENV,
  KICAD_PYTHON_RUNTIME_ENV,
  KICAD_PYTHON_SITE_ENV,
  kicadPythonChildEnvironment,
  parseKiCadPythonRuntimeRecord,
  readKiCadPythonRuntime,
} from '../src/runtime.js'

const DESKTOP_INTERPRETER = 'C:\\Program Files\\DSH\\resources\\runtime\\primary-runtime\\dependencies\\python\\python.exe'
const DESKTOP_SITE = 'C:\\Program Files\\DSH\\resources\\runtime\\primary-runtime\\dependencies\\python-kicad\\site-packages'

const record = {
  available: true,
  source: 'bundled',
  executablePath: DESKTOP_INTERPRETER,
  sitePackages: DESKTOP_SITE,
  version: '3.12.14',
  kicadPythonVersion: '0.9.2',
  apiVersion: '10.0.8-0-ge432beac26',
  capabilities: { ipcClient: true },
}

const saved = { ...process.env }

afterEach(() => {
  for (const key of [KICAD_PYTHON_ENV, KICAD_PYTHON_RUNTIME_ENV, KICAD_PYTHON_SITE_ENV]) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
})

function withEnvironment(values: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

describe('capability record parsing', () => {
  it('reads the desktop record as a typed runtime', () => {
    const runtime = parseKiCadPythonRuntimeRecord(JSON.stringify(record))
    expect(runtime?.available).toBe(true)
    expect(runtime?.source).toBe('desktop')
    expect(runtime?.executablePath).toBe(DESKTOP_INTERPRETER)
    expect(runtime?.sitePackages).toBe(DESKTOP_SITE)
    expect(runtime?.kicadPythonVersion).toBe('0.9.2')
    expect(runtime?.apiVersion).toBe('10.0.8-0-ge432beac26')
    expect(runtime?.capabilities.ipcClient).toBe(true)
  })

  it('never reports a record without an interpreter as available', () => {
    expect(parseKiCadPythonRuntimeRecord(JSON.stringify({ available: true }))?.available).toBe(false)
    expect(parseKiCadPythonRuntimeRecord(JSON.stringify({ available: true, executablePath: '  ' }))?.available).toBe(false)
  })

  it('rejects malformed JSON instead of throwing', () => {
    expect(parseKiCadPythonRuntimeRecord('{not json')).toBeUndefined()
    expect(parseKiCadPythonRuntimeRecord('[]')).toBeUndefined()
    expect(parseKiCadPythonRuntimeRecord('null')).toBeUndefined()
  })
})

describe('runtime selection', () => {
  it('prefers the validated desktop record over a bare variable', () => {
    const runtime = readKiCadPythonRuntime({
      [KICAD_PYTHON_ENV]: 'C:\\Python311\\python.exe',
      [KICAD_PYTHON_RUNTIME_ENV]: JSON.stringify(record),
    })
    expect(runtime.source).toBe('desktop')
    expect(runtime.executablePath).toBe(DESKTOP_INTERPRETER)
    expect(runtime.pythonVersion).toBe('3.12.14')
  })

  it('still honours a bare DSH_KICAD_PYTHON for standalone installs', () => {
    const runtime = readKiCadPythonRuntime({ [KICAD_PYTHON_ENV]: '/usr/bin/python3' })
    expect(runtime.available).toBe(true)
    expect(runtime.source).toBe('environment')
    expect(runtime.executablePath).toBe('/usr/bin/python3')
    expect(runtime.sitePackages).toBeUndefined()
    // A path alone proves nothing about kipy.
    expect(runtime.capabilities.ipcClient).toBe(false)
  })

  it('accepts an explicit site-packages alongside the bare variable', () => {
    const runtime = readKiCadPythonRuntime({
      [KICAD_PYTHON_ENV]: '/opt/dsh/python/bin/python3',
      [KICAD_PYTHON_SITE_ENV]: '/opt/dsh/kicad-site',
    })
    expect(runtime.sitePackages).toBe('/opt/dsh/kicad-site')
  })

  it('reports "none" when nothing is configured', () => {
    const runtime = readKiCadPythonRuntime({})
    expect(runtime.available).toBe(false)
    expect(runtime.source).toBe('none')
    expect(runtime.capabilities.ipcClient).toBe(false)
  })

  it('falls back to the variable when the desktop marked the capability unavailable', () => {
    const runtime = readKiCadPythonRuntime({
      [KICAD_PYTHON_ENV]: '/usr/bin/python3',
      [KICAD_PYTHON_RUNTIME_ENV]: JSON.stringify({ available: false, failure: 'no payload' }),
    })
    expect(runtime.source).toBe('environment')
    expect(runtime.executablePath).toBe('/usr/bin/python3')
  })

  it('reads no KiCad IPC socket or token of its own', () => {
    const runtime = readKiCadPythonRuntime({
      [KICAD_PYTHON_ENV]: '/usr/bin/python3',
      KICAD_API_SOCKET: 'ipc:///tmp/kicad/api.sock',
      KICAD_API_TOKEN: 'secret',
    })
    expect(JSON.stringify(runtime)).not.toContain('secret')
    expect(JSON.stringify(runtime)).not.toContain('api.sock')
  })
})

describe('child process environment', () => {
  it('adds the isolated site-packages in front of the inherited path', () => {
    const base = { PATH: '/usr/bin', PYTHONPATH: '/inherited' }
    const environment = kicadPythonChildEnvironment('/opt/dsh/kicad-site', base)
    const separator = process.platform === 'win32' ? ';' : ':'
    expect(environment?.PYTHONPATH).toBe(`/opt/dsh/kicad-site${separator}/inherited`)
    expect(environment?.PYTHONNOUSERSITE).toBe('1')
    expect(environment?.PATH).toBe('/usr/bin')
    expect(base).toEqual({ PATH: '/usr/bin', PYTHONPATH: '/inherited' })
  })

  it('is a no-op without a site-packages, so the child inherits unchanged', () => {
    expect(kicadPythonChildEnvironment(undefined, {})).toBeUndefined()
  })

  it('never adds a KiCad IPC socket or token', () => {
    const environment = kicadPythonChildEnvironment('/opt/dsh/kicad-site', {})
    expect(environment?.KICAD_API_SOCKET).toBeUndefined()
    expect(environment?.KICAD_API_TOKEN).toBeUndefined()
  })
})

describe('configuration resolution', () => {
  it('takes the desktop interpreter and its isolated site-packages', () => {
    withEnvironment({ [KICAD_PYTHON_ENV]: DESKTOP_INTERPRETER, [KICAD_PYTHON_RUNTIME_ENV]: JSON.stringify(record) })
    const config = resolveKicadConfig()
    expect(config.pythonPath).toBe(DESKTOP_INTERPRETER)
    // Desktop injects both variables, so the path also arrives through the
    // environment; the capability record is still what authorises it.
    expect(config.pythonSource).toBe('desktop')
    expect(config.sitePackages).toBe(DESKTOP_SITE)
  })

  it('reports the desktop source when only the capability record is present', () => {
    withEnvironment({ [KICAD_PYTHON_ENV]: undefined, [KICAD_PYTHON_RUNTIME_ENV]: JSON.stringify(record) })
    const config = resolveKicadConfig()
    expect(config.pythonPath).toBe(DESKTOP_INTERPRETER)
    expect(config.pythonSource).toBe('desktop')
    expect(config.sitePackages).toBe(DESKTOP_SITE)
  })

  it('lets explicit plugin config win without inheriting the desktop site-packages', () => {
    withEnvironment({ [KICAD_PYTHON_ENV]: DESKTOP_INTERPRETER, [KICAD_PYTHON_RUNTIME_ENV]: JSON.stringify(record) })
    const config = resolveKicadConfig({ pythonPath: '/opt/kicad/bin/python3' })
    expect(config.pythonPath).toBe('/opt/kicad/bin/python3')
    expect(config.pythonSource).toBe('config')
    // Another interpreter's site-packages would resolve kipy against mismatched binaries.
    expect(config.sitePackages).toBeUndefined()
  })

  it('keeps an explicitly supplied site-packages', () => {
    withEnvironment({ [KICAD_PYTHON_ENV]: undefined, [KICAD_PYTHON_RUNTIME_ENV]: undefined })
    const config = resolveKicadConfig({ pythonPath: '/opt/kicad/bin/python3', sitePackages: '/opt/kicad/site' })
    expect(config.sitePackages).toBe('/opt/kicad/site')
  })

  it('keeps the historical default when nothing is configured', () => {
    withEnvironment({ [KICAD_PYTHON_ENV]: undefined, [KICAD_PYTHON_RUNTIME_ENV]: undefined })
    const config = resolveKicadConfig()
    expect(config.pythonPath).toBe('python3')
    expect(config.pythonSource).toBe('default')
    expect(config.sitePackages).toBeUndefined()
  })
})
