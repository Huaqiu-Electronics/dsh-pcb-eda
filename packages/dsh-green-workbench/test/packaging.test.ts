import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (name: string): string => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')
const pkg = JSON.parse(read('package.json')) as {
  name: string
  main: string
  types: string
  exports: Record<string, string | { default: string }>
  files: string[]
  dependencies?: Record<string, string>
  dsh: { bundle: { patch: string }, client: { platform: string, inject: string[] } }
}
const tsdown = read('tsdown.config.ts')

/** `{ "./client": "./lib/client.js" }` and `{ "./client": { default: … } }` both occur. */
const target = (subpath: string): string | undefined => {
  const entry = pkg.exports[subpath]
  return typeof entry === 'string' ? entry : entry?.default
}

/**
 * The browser half is compiled now, so tsdown owns the wrapper — but the Loader
 * still reads the package id out of that wrapper, and the id lives as a literal
 * in the build config. These are the places the same name has to appear.
 */
describe('packaging identity', () => {
  it('wraps the client bundle under this package name', () => {
    const declared = /const CLIENT_ID = '([^']+)'/u.exec(tsdown)?.[1]
    expect(declared).toBe(pkg.name)
    // The banner is what the Loader actually parses; it must interpolate the id
    // rather than repeat a second literal.
    expect(tsdown).toContain('id: ${JSON.stringify(CLIENT_ID)}')
  })

  it('is mounted by a patch that names this package', () => {
    expect(read('cordis.patch.yml')).toContain(`name: '${pkg.name}'`)
    expect(pkg.files).toContain(pkg.dsh.bundle.patch.replace(/^\.\//u, ''))
  })

  it('exports the built client the build config produces', () => {
    // The client entry is a compilation input, not a shipped source file: the
    // export must point at `lib`, and the build must actually emit that name.
    expect(target('./client')).toBe('./lib/client.js')
    expect(tsdown).toContain(`entry: { client: './src/client/index.ts' }`)
    expect(tsdown).toContain(`entryFileNames: 'client.js'`)
    expect(pkg.files).toContain('lib')
  })

  it('resolves both entries to real files once built', () => {
    for (const entry of [pkg.main, pkg.types, target('./client')]) {
      expect(entry, 'manifest entry').toBeTruthy()
      expect(existsSync(new URL(`../${String(entry).replace(/^\.\//u, '')}`, import.meta.url)), `${entry} missing — run pnpm build`).toBe(true)
    }
  })

  it('loads the client seats its theme actually uses', () => {
    // The manifest is the authority for what the Loader mounts alongside this
    // skin; the client imports these packages for their slot declarations.
    expect(pkg.dsh.client.inject).toEqual(expect.arrayContaining([
      '@deepseek-ai/dsh-client-ui-theme',
      '@deepseek-ai/dsh-client-ui-renderer',
      '@deepseek-ai/dsh-client-ui-sidebar',
      '@deepseek-ai/dsh-client-ui-conversation',
    ]))
  })

  it('ships no runtime dependencies', () => {
    // Everything is resolved by the running application (React, the host
    // packages) or compiled in. A dependency here would be a second copy of
    // the client inside the app.
    expect(pkg.dependencies ?? {}).toEqual({})
  })
})
