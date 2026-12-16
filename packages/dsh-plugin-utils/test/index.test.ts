import { describe, expect, it } from 'vitest'
import {
  HOST_SERVICE, HostContextError, NATIVE_TOOLS_SERVICE, clientCapabilities, clientHostContext, hostOf, isHostContext,
  optionalHostOf, optionalNativeTools, provideHost, serverCapabilities, serverHostContext,
} from '../src/index'
import { fakeCtx } from './fake-ctx'

describe('capability tables', () => {
  it('desktop deployment reaches the user machine; server deployment only its own disk', () => {
    expect(serverCapabilities('desktop')).toEqual({
      localFilesystem: true, localProcessExecution: true, serverFilesystem: true, serverProcessExecution: true,
    })
    expect(serverCapabilities('server')).toEqual({
      localFilesystem: false, localProcessExecution: false, serverFilesystem: true, serverProcessExecution: true,
    })
  })

  it('only the desktop shell has the preload bridge and native dialogs', () => {
    expect(clientCapabilities('desktop')).toEqual({ desktopBridge: true, nativeFileDialogs: true, browserApis: true, nativeEmbedding: false })
    expect(clientCapabilities('web')).toEqual({ desktopBridge: false, nativeFileDialogs: false, browserApis: true, nativeEmbedding: false })
  })

  it('native embedding needs both the desktop shell and the composition fact', () => {
    expect(clientCapabilities('desktop', true).nativeEmbedding).toBe(true)
    expect(clientCapabilities('web', true).nativeEmbedding).toBe(false)
    expect(clientCapabilities('desktop', false).nativeEmbedding).toBe(false)
    expect(isHostContext(clientHostContext('desktop', true))).toBe(true)
    expect(clientHostContext('desktop', true).nativeEmbedding).toBe(true)
    // The capability cannot be widened without the fact.
    expect(isHostContext({ ...clientHostContext('desktop', false), capabilities: clientCapabilities('desktop', true) })).toBe(false)
  })

  it('rejects an unknown fact instead of defaulting', () => {
    expect(() => serverCapabilities('local' as never)).toThrow(HostContextError)
    expect(() => clientCapabilities('tui' as never)).toThrow(HostContextError)
  })

  it('freezes the table so a consumer cannot widen it', () => {
    expect(Object.isFrozen(serverCapabilities('server'))).toBe(true)
    expect(Object.isFrozen(clientCapabilities('web'))).toBe(true)
  })
})

describe('isHostContext', () => {
  it('accepts the contexts this package builds', () => {
    expect(isHostContext(serverHostContext('desktop'))).toBe(true)
    expect(isHostContext(clientHostContext('web'))).toBe(true)
  })

  it('rejects a context whose capabilities do not match its fact', () => {
    expect(isHostContext({ side: 'server', deployment: 'server', capabilities: serverCapabilities('desktop') })).toBe(false)
    expect(isHostContext({ side: 'client', shell: 'web', capabilities: clientCapabilities('desktop') })).toBe(false)
  })

  it('rejects unknown sides, facts and non-objects', () => {
    expect(isHostContext(undefined)).toBe(false)
    expect(isHostContext('desktop')).toBe(false)
    expect(isHostContext({ side: 'host' })).toBe(false)
    expect(isHostContext({ side: 'server', deployment: 'cloud', capabilities: {} })).toBe(false)
  })
})

describe('hostOf', () => {
  it('returns the registered context', () => {
    const ctx = fakeCtx({ [HOST_SERVICE]: serverHostContext('desktop') })
    expect(hostOf(ctx).side).toBe('server')
  })

  it('fails clearly when nothing registered a context', () => {
    expect(() => hostOf(fakeCtx())).toThrow(/no host context is registered/)
    expect(() => hostOf(fakeCtx())).toThrow(HostContextError)
  })

  it('fails on a malformed service rather than trusting it', () => {
    expect(() => hostOf(fakeCtx({ [HOST_SERVICE]: { side: 'server' } }))).toThrow(/not a valid host context/)
  })

  it('optionalHostOf distinguishes absent from malformed', () => {
    expect(optionalHostOf(fakeCtx())).toBeUndefined()
    expect(() => optionalHostOf(fakeCtx({ [HOST_SERVICE]: {} }))).toThrow(HostContextError)
  })
})

describe('optionalNativeTools', () => {
  it('returns the registry the Desktop Host published', () => {
    const registry = { resolve: async () => undefined }
    expect(optionalNativeTools(fakeCtx({ [NATIVE_TOOLS_SERVICE]: registry }))).toBe(registry)
  })

  it('treats an absent service as a build without native tools', () => {
    expect(optionalNativeTools(fakeCtx())).toBeUndefined()
  })

  it('reports a service that cannot resolve rather than degrading silently', () => {
    expect(() => optionalNativeTools(fakeCtx({ [NATIVE_TOOLS_SERVICE]: {} }))).toThrow(HostContextError)
    expect(() => optionalNativeTools(fakeCtx({ [NATIVE_TOOLS_SERVICE]: { resolve: 'xiaoqiu' } })))
      .toThrow(/not a native-tool registry/)
  })
})

describe('provideHost', () => {
  it('registers once and returns the same context on a second call', () => {
    const ctx = fakeCtx()
    const first = provideHost(ctx, serverHostContext('desktop'))
    const second = provideHost(ctx, serverHostContext('desktop'))
    expect(second).toBe(first)
    expect(ctx.provides).toBe(1)
    expect(ctx.services.get(HOST_SERVICE)).toBe(first)
  })

  it('refuses a conflicting fact instead of overriding it', () => {
    const ctx = fakeCtx()
    provideHost(ctx, serverHostContext('desktop'))
    expect(() => provideHost(ctx, serverHostContext('server'))).toThrow(/different host context/)
    expect(() => provideHost(ctx, clientHostContext('web'))).toThrow(/different host context/)
  })

  it('refuses a context that cannot provide services', () => {
    const readOnly = { get: () => undefined }
    expect(() => provideHost(readOnly, serverHostContext('server'))).toThrow(/cannot provide services/)
  })
})
