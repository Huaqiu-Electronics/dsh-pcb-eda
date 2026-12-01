import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

const read = (name: string): string => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')
const pkg = JSON.parse(read('package.json')) as {
  name: string
  files: string[]
  dsh: { client: { inject: string[] } }
}

/**
 * The window is C# and the two scripts are hand-written, so no compiler checks
 * the seams between them. These assertions are those seams: the identity the
 * Loader mounts, the placeholder the build must find, and the sources the
 * binary is compiled from.
 */
describe('packaging identity', () => {
  it('registers itself under this package name', () => {
    expect(read('src/client.js')).toContain(`id: "${pkg.name}"`)
  })

  it('is mounted by a patch that names this package', () => {
    expect(read('cordis.patch.yml')).toContain(`name: '${pkg.name}'`)
  })

  it('waits for the Host service its own entry point injects', async () => {
    // The Host half registers a route, so it is useless without `webServer`;
    // asking for it late is how a plugin mounts and then never runs.
    const host = await import('../src/host.mjs')
    expect(host.name).toBe(pkg.name)
    expect(host.inject).toContain('webServer')
  })

  it('leaves the portrait for the build to inline', () => {
    // A client module cannot fetch an asset from the install directory, so the
    // single placeholder is the only way the image reaches the browser.
    expect(read('src/client.js')).toContain('__XIAOQIU_PORTRAIT__')
  })

  it('compiles the sources it ships and embeds the atlas it declares', () => {
    const build = read('build.mjs')
    expect(build).toContain("'host.mjs'")
    expect(build).toContain("'launcher.png'")
    expect(build).toContain("'DesktopPet.cs'")
    expect(build).toContain("'desktop.manifest'")
    expect(build).toContain("'cat-atlas.png'")
    // The resource name the C# looks up by string; stop and the window renders
    // without a pet.
    expect(build).toContain(',cat.png')
  })

  it('ships the browser half and the binary, not the sources', () => {
    // `src` also holds the 2 MiB atlas that is already embedded in the exe, so
    // shipping it would double the download for no gain.
    expect(pkg.files).toContain('lib')
    expect(pkg.files).not.toContain('src')
    expect(pkg.dsh.client.inject).toEqual(expect.arrayContaining([
      '@deepseek-ai/dsh-client-ui-session',
      '@deepseek-ai/dsh-client-ui-sidebar',
    ]))
  })
})

/**
 * A packed Desktop install keeps this package's JavaScript inside `app.asar` and
 * unpacks only the window binary. `CreateProcess` cannot run a program that lives
 * in an archive — `spawn` throws `EFTYPE` — so resolution has to leave it.
 */
describe('packed install', () => {
  it('starts the window binary from its unpacked twin', async () => {
    const host = await import('../src/host.mjs')
    const root = mkdtempSync(join(tmpdir(), 'xiaoqiu-pack-'))
    try {
      const relative = join('dsh', 'node_modules', '@huaqiu', 'dsh-xiaoqiu', 'lib')
      const packed = join(root, 'resources', 'app.asar', relative)
      const unpacked = join(root, 'resources', 'app.asar.unpacked', relative)
      mkdirSync(packed, { recursive: true })
      mkdirSync(unpacked, { recursive: true })
      writeFileSync(join(packed, 'host.mjs'), '')
      writeFileSync(join(unpacked, 'Xiaoqiu.exe'), 'MZ')

      expect(host.executablePath(pathToFileURL(join(packed, 'host.mjs')).href))
        .toBe(join(unpacked, 'Xiaoqiu.exe'))
      // A source checkout and an archive the packer forgot to unpack both keep
      // their own path, so the failure names the path it actually tried.
      expect(host.unpackedPath(join(root, 'checkout', 'lib', 'Xiaoqiu.exe')))
        .toBe(join(root, 'checkout', 'lib', 'Xiaoqiu.exe'))
      expect(host.unpackedPath(join(packed, 'Missing.exe'))).toBe(join(packed, 'Missing.exe'))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
