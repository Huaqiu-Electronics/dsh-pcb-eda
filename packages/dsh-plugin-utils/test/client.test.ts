import { describe, expect, it } from 'vitest'
import { HOST_SERVICE, HostContextError, NATIVE_EMBEDDING_FACT, SHELL_FACT } from '../src/index'
import { clientHostOf, optionalClientHostOf, provideClientHost, readShell } from '../src/client'
import { fakeCtx } from './fake-ctx'

describe('readShell', () => {
  it('reads the composition fact', () => {
    expect(readShell(fakeCtx({ [SHELL_FACT]: 'desktop' }))).toBe('desktop')
    expect(readShell(fakeCtx({ [SHELL_FACT]: 'web' }))).toBe('web')
  })

  it('fails rather than assuming web when the fact is absent', () => {
    expect(() => readShell(fakeCtx())).toThrow(HostContextError)
    expect(() => readShell(fakeCtx())).toThrow(/client composition must supply it/)
  })

  it('fails on a fact that is not a known shell', () => {
    for (const value of ['', 'electron', 'browser', 1, null]) {
      expect(() => readShell(fakeCtx({ [SHELL_FACT]: value }))).toThrow(/not a known shell/)
    }
  })
})

describe('client host context', () => {
  it('gives the desktop shell the bridge and native dialogs', () => {
    const host = clientHostOf(fakeCtx({ [SHELL_FACT]: 'desktop' }))
    expect(host).toEqual({
      side: 'client',
      shell: 'desktop',
      nativeEmbedding: false,
      capabilities: { desktopBridge: true, nativeFileDialogs: true, browserApis: true, nativeEmbedding: false },
    })
  })

  it('reports native window embedding from the composition fact', () => {
    const host = clientHostOf(fakeCtx({ [SHELL_FACT]: 'desktop', [NATIVE_EMBEDDING_FACT]: true }))
    expect(host.nativeEmbedding).toBe(true)
    expect(host.capabilities.nativeEmbedding).toBe(true)
    // Only an explicit desktop fact enables it; a browser never embeds native windows.
    expect(clientHostOf(fakeCtx({ [SHELL_FACT]: 'web', [NATIVE_EMBEDDING_FACT]: true })).capabilities.nativeEmbedding).toBe(false)
    expect(clientHostOf(fakeCtx({ [SHELL_FACT]: 'desktop', [NATIVE_EMBEDDING_FACT]: 'yes' })).capabilities.nativeEmbedding).toBe(false)
  })

  it('gives a browser shell no desktop capability', () => {
    const host = clientHostOf(fakeCtx({ [SHELL_FACT]: 'web' }))
    expect(host.capabilities.desktopBridge).toBe(false)
    expect(host.capabilities.nativeFileDialogs).toBe(false)
    expect(host.capabilities.browserApis).toBe(true)
  })

  it('registers once and tolerates a sibling asking for the same context', () => {
    const ctx = fakeCtx({ [SHELL_FACT]: 'desktop' })
    const first = provideClientHost(ctx)
    expect(provideClientHost(ctx)).toBe(first)
    expect(ctx.provides).toBe(1)
    expect(ctx.services.get(HOST_SERVICE)).toBe(first)
  })

  it('returns undefined for an unsupplied fact only in the optional form', () => {
    expect(optionalClientHostOf(fakeCtx())).toBeUndefined()
    expect(() => clientHostOf(fakeCtx())).toThrow(HostContextError)
  })
})
