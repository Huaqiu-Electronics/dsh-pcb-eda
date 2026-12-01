import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (name: string): string => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')
const pkg = JSON.parse(read('package.json')) as {
  name: string
  files: string[]
  dsh: { client: { inject: string[] } }
}

/**
 * The browser half is not compiled, so nothing in the build would notice it
 * claiming another package's identity. These are the three places the same name
 * has to appear, and they are the ones that drift when a file is copied between
 * repos.
 */
describe('packaging identity', () => {
  const client = read('src/client.js')

  it('registers itself under this package name', () => {
    expect(client).toContain(`id: "${pkg.name}"`)
  })

  it('is mounted by a patch that names this package', () => {
    expect(read('cordis.patch.yml')).toContain(`name: '${pkg.name}'`)
  })

  it('ships the browser half it exports', () => {
    expect(pkg.files).toContain('lib')
    expect(read('tsdown.config.ts')).toContain('src/client.js')
  })

  it('loads the client seats its theme actually uses', () => {
    // The client's own `inject` list is the authority for what it touches; the
    // manifest must not be narrower, or the Loader mounts it without them.
    expect(pkg.dsh.client.inject).toEqual(expect.arrayContaining([
      '@deepseek-ai/dsh-client-ui-theme',
      '@deepseek-ai/dsh-client-ui-renderer',
      '@deepseek-ai/dsh-client-ui-sidebar',
    ]))
  })
})
