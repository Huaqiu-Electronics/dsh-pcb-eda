import { describe, expect, it } from 'vitest'
import { HOST_SERVICE, HostContextError, DEPLOYMENT_FACT } from '../src/index'
import { deploymentOfProfile, optionalServerHostOf, provideServerHost, readDeployment, serverHostOf } from '../src/server'
import { fakeCtx } from './fake-ctx'

describe('deploymentOfProfile', () => {
  it('treats only the Electron launcher profile as desktop', () => {
    expect(deploymentOfProfile('desktop')).toBe('desktop')
    expect(deploymentOfProfile('Desktop')).toBe('desktop')
  })

  it('keeps every other profile on the server', () => {
    for (const profile of ['web', 'default', 'tui', 'headless', 'rescue', 'my-desktop']) {
      expect(deploymentOfProfile(profile)).toBe('server')
    }
  })
})

describe('readDeployment', () => {
  it('reads the launcher profile fact', () => {
    expect(readDeployment(fakeCtx({ [DEPLOYMENT_FACT]: { name: 'desktop' } }))).toBe('desktop')
    expect(readDeployment(fakeCtx({ [DEPLOYMENT_FACT]: { name: 'web' } }))).toBe('server')
  })

  it('fails rather than assuming a deployment when the fact is absent', () => {
    expect(() => readDeployment(fakeCtx())).toThrow(HostContextError)
    expect(() => readDeployment(fakeCtx())).toThrow(/not booted through dsh/)
  })

  it('fails when the fact carries no profile name', () => {
    expect(() => readDeployment(fakeCtx({ [DEPLOYMENT_FACT]: {} }))).toThrow(/name is missing/)
    expect(() => readDeployment(fakeCtx({ [DEPLOYMENT_FACT]: { name: '' } }))).toThrow(/name is missing/)
  })
})

describe('server host context', () => {
  it('derives desktop capabilities for the Electron profile', () => {
    const host = serverHostOf(fakeCtx({ [DEPLOYMENT_FACT]: { name: 'desktop' } }))
    expect(host).toEqual({
      side: 'server',
      deployment: 'desktop',
      capabilities: {
        localFilesystem: true, localProcessExecution: true, serverFilesystem: true, serverProcessExecution: true,
      },
    })
  })

  it('degrades to server capabilities for dsh web', () => {
    const host = serverHostOf(fakeCtx({ [DEPLOYMENT_FACT]: { name: 'web' } }))
    expect(host.deployment).toBe('server')
    expect(host.capabilities.localFilesystem).toBe(false)
    expect(host.capabilities.serverFilesystem).toBe(true)
  })

  it('registers the service once for later rows', () => {
    const ctx = fakeCtx({ [DEPLOYMENT_FACT]: { name: 'desktop' } })
    const first = provideServerHost(ctx)
    expect(provideServerHost(ctx)).toBe(first)
    expect(ctx.services.get(HOST_SERVICE)).toBe(first)
    expect(ctx.provides).toBe(1)
  })

  it('returns undefined for an unmounted launcher only in the optional form', () => {
    expect(optionalServerHostOf(fakeCtx())).toBeUndefined()
    expect(() => serverHostOf(fakeCtx())).toThrow(HostContextError)
  })
})
