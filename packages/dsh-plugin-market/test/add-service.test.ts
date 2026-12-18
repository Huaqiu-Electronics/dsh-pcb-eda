import { describe, expect, it } from 'vitest'
import {
  isRegistryUrl,
  managementFailureResult,
  toAddInspection,
  toAddInstallResult,
  toAddRegistries,
} from '../src/host/add-service'

describe('add-service mapping', () => {
  it('accepts http(s) registry URLs only', () => {
    expect(isRegistryUrl('https://registry.npmjs.org/')).toBe(true)
    expect(isRegistryUrl('http://npm.example.com')).toBe(true)
    expect(isRegistryUrl('ftp://npm.example.com')).toBe(false)
    expect(isRegistryUrl('not a url')).toBe(false)
  })

  it('narrows an accepted and a refused inspection', () => {
    const registryAnswer = {
      status: 'accepted',
      kind: 'registry',
      name: '@fixture/added',
      version: '1.2.3',
      description: 'Fixture',
      registry: 'https://registry.npmjs.org/',
      bundle: true,
    }
    expect(toAddInspection(registryAnswer)).toEqual({
      status: 'accepted',
      kind: 'registry',
      name: '@fixture/added',
      version: '1.2.3',
      description: 'Fixture',
    })
    expect(toAddInspection({
      status: 'accepted',
      kind: 'path',
      host: 'localhost',
      name: '',
    })).toEqual({ status: 'accepted', kind: 'path', host: 'localhost' })
    expect(toAddInspection({ status: 'refused', problem: 'not-found', reason: 'nothing named that' })).toEqual({
      status: 'refused',
      problem: 'not-found',
      reason: 'nothing named that',
    })
    expect(toAddInspection({})).toEqual({
      status: 'refused',
      problem: 'unknown',
      reason: 'the plugin manager refused this spec',
      reasonCode: 'problem.refused',
    })
  })

  it('builds the offered registries with one default and distinct alternatives', () => {
    expect(toAddRegistries({
      registry: 'https://registry.npmjs.org/',
      fallbackRegistries: ['https://registry.npmmirror.com/', 'https://registry.npmjs.org'],
      resolved: 'https://registry.npmmirror.com',
    })).toEqual({
      defaultUrl: 'https://registry.npmjs.org/',
      urls: ['https://registry.npmmirror.com/'],
    })
    // No configured first registry: pnpm's own configuration names the default.
    expect(toAddRegistries({ registry: null, fallbackRegistries: [], resolved: 'https://registry.npmmirror.com' })).toEqual({
      defaultUrl: 'https://registry.npmmirror.com/',
      urls: [],
    })
    expect(toAddRegistries({})).toEqual({ defaultUrl: null, urls: [] })
  })

  it('narrows a settled install, keeping the output tail and awaiting build approvals', () => {
    const output = 'x'.repeat(5000) + 'tail'
    const mapped = toAddInstallResult({
      changed: true,
      application: 'applied',
      bundle: '@fixture/added',
      version: '1.2.3',
      enabled: false,
      pendingBuilds: ['esbuild', ''],
      packageResult: { output },
      logPath: '/tmp/install.log',
    })
    expect(mapped).toMatchObject({
      changed: true,
      application: 'applied',
      bundle: '@fixture/added',
      version: '1.2.3',
      enabled: false,
      pendingBuilds: ['esbuild'],
      logPath: '/tmp/install.log',
    })
    expect(mapped.output?.endsWith('tail')).toBe(true)
    expect(mapped.output?.length).toBe(4000)
  })

  it('keeps the management error with its incompatible packages', () => {
    expect(toAddInstallResult({
      changed: false,
      application: 'failed',
      error: {
        code: 'incompatible-version',
        incompatible: [{ name: '@fixture/added', version: '1.0.0', runtimeVersion: '0.2.2-rc.1' }, { nope: true }],
      },
    }).error).toEqual({ code: 'incompatible-version', incompatible: ['@fixture/added@1.0.0'] })
    expect(toAddInstallResult({ application: 'weird' }).application).toBe('failed')
  })

  it('turns a rejected management failure into a failed result, leaving transport errors to throw', () => {
    expect(managementFailureResult({
      code: 'already-installed',
      message: 'already installed',
      incompatible: [{ name: '@fixture/added', version: '1.0.0' }],
    })).toEqual({
      changed: false,
      application: 'failed',
      error: { code: 'already-installed', diagnostic: 'already installed', incompatible: ['@fixture/added@1.0.0'] },
    })
    expect(managementFailureResult(new Error('socket closed'))).toBeNull()
    expect(managementFailureResult(null)).toBeNull()
  })
})
