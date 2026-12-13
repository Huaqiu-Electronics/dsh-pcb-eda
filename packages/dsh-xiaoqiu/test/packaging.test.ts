import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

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
    // placeholder is the only way the image reaches the browser.
    expect(read('src/client.js')).toContain('__XIAOQIU_PORTRAIT__')
  })

  it('inlines every portrait, not just the first', () => {
    // The section draws the portrait twice (header and wake-button icon). A
    // string `replace` handles one, so the second stayed a literal placeholder
    // and the button rendered a broken image.
    const src = read('src/client.js')
    const uses = src.match(/__XIAOQIU_PORTRAIT__/g)?.length ?? 0
    expect(uses).toBeGreaterThan(1)
    const build = read('build.mjs')
    expect(build).toContain('client.split(PLACEHOLDER).join(')
    expect(build).not.toMatch(/client\.replace\(\s*['"]__XIAOQIU_PORTRAIT__/)
    // A survived placeholder is an error, not a warning.
    expect(build).toContain('survived rendering')
  })

  it('remembers a hidden pet across host restarts', () => {
    // Hiding writes the choice beside the saved position; the next start reads it
    // back instead of opening the window, and a wake deletes it. `Run(window)`
    // shows unconditionally, so the window must no longer be handed to it.
    const pet = read('src/DesktopPet.cs')
    expect(pet).toContain('hidden.txt')
    expect(pet).toContain('hidden = HiddenOnDisk()')
    expect(pet).toContain('SetHidden(true)')
    expect(pet).toContain('SetHidden(false)')
    expect(pet).toContain('EnsureHandle')
    expect(pet).not.toMatch(/app\.Run\(\s*new DesktopPet/)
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
      '@deepseek-ai/dsh-client-locale',
      '@deepseek-ai/dsh-client-ui-session',
      '@deepseek-ai/dsh-client-ui-slots',
    ]))
    expect(pkg.dsh.client.inject).not.toContain('@deepseek-ai/dsh-client-ui-sidebar')
  })
})

/**
 * The window binary is owned by the Desktop package, not by this npm package:
 * the Host resolves it and this plugin starts it. A guessed installation path is
 * exactly the failure mode that left the window closed without a diagnostic.
 */
describe('packaged native tool', () => {
  const contextWith = (registry: unknown): { get: (name: string) => unknown } => ({
    get: name => (name === 'desktopNativeTools' ? registry : undefined),
  })
  const packaged = join('C:', 'Program Files', 'Huaqiu', 'resources', 'native-tools', 'win32-x64', 'Xiaoqiu.exe')

  it('reads the service key the shared host contract publishes', async () => {
    const host = await import('../src/host.mjs')
    const contract = readFileSync(new URL('../../dsh-plugin-utils/src/index.ts', import.meta.url), 'utf8')
    expect(host.NATIVE_TOOLS_SERVICE).toBe('desktopNativeTools')
    expect(contract).toContain(`NATIVE_TOOLS_SERVICE = '${host.NATIVE_TOOLS_SERVICE}'`)
  })

  it('launches the path the Desktop Host resolved', async () => {
    const host = await import('../src/host.mjs')
    const asked: string[] = []
    const located = await host.resolveWindow({
      context: contextWith({ resolve: async (name: string) => { asked.push(name); return { name, executablePath: packaged } } }),
      development: false,
      moduleUrl: import.meta.url,
    })
    expect(asked).toEqual(['xiaoqiu'])
    expect(located).toEqual({ executablePath: packaged })
  })

  it('reports the missing capability instead of guessing a path', async () => {
    const host = await import('../src/host.mjs')
    const located = await host.resolveWindow({ context: {}, development: false, moduleUrl: import.meta.url })
    expect(located.executablePath).toBeUndefined()
    expect(located.diagnostic).toMatch(/desktopNativeTools/u)
    expect(located.diagnostic).not.toMatch(/Xiaoqiu\.exe/u)
  })

  it('reports an application package that carries no window binary', async () => {
    const host = await import('../src/host.mjs')
    const located = await host.resolveWindow({
      context: contextWith({ resolve: async () => undefined }),
      development: false,
      moduleUrl: import.meta.url,
    })
    expect(located.executablePath).toBeUndefined()
    expect(located.diagnostic).toMatch(/resources\/native-tools/u)
  })

  it('reports a discovery failure rather than falling through to a stale binary', async () => {
    const host = await import('../src/host.mjs')
    const located = await host.resolveWindow({
      context: contextWith({ resolve: async () => { throw new Error('manifest is unreadable') } }),
      development: false,
      moduleUrl: import.meta.url,
    })
    expect(located.executablePath).toBeUndefined()
    expect(located.diagnostic).toMatch(/manifest is unreadable/u)
  })

  it('falls back to its own build only when the development flag was passed', async () => {
    const host = await import('../src/host.mjs')
    const located = await host.resolveWindow({
      context: contextWith({ resolve: async () => undefined }),
      development: true,
      moduleUrl: import.meta.url,
    })
    // The package's own `src/Xiaoqiu.exe` does not exist in a checkout; the fallback
    // is the path beside this module either way, never a Desktop installation guess.
    expect(located.executablePath).toBe(host.executablePath(import.meta.url))
    expect(located.executablePath).not.toBe(packaged)
  })
})

/**
 * A packed Desktop install keeps this package's JavaScript inside `app.asar` and
 * unpacks only the window binary. `CreateProcess` cannot run a program that lives
 * in an archive — `spawn` throws `EFTYPE` — so the development fallback has to
 * leave it.
 */
describe('packed install', () => {
  it('starts the window binary from its unpacked twin', async () => {    const host = await import('../src/host.mjs')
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

/** The browser half as the ModuleLoader sees it, before the build inlines the portrait. */
interface ClientEntry {
  id: string
  factory(require: (name: string) => unknown): {
    inject: string[]
    apply(ctx: unknown): void
  }
}

interface Element {
  type: string
  props: Record<string, unknown>
  children: unknown[]
}

/**
 * Mount the raw client module with fake DSH faces. These assertions cover the
 * seam no compiler can see: the slot name, the registration identity, and the
 * wake action on the row that replaced the sidebar icon.
 */
describe('settings section', () => {
  it('registers one Settings row whose button wakes the desktop pet', async () => {
    const source = read('src/client.js')
    expect(source).not.toContain('sidebar.footer.action')
    expect(source).not.toContain('huaqiu-xiaoqiu-wake')

    const fetch = vi.fn(async () => ({ ok: true, status: 204 }))
    let entry: ClientEntry | undefined
    runInNewContext(source, {
      window: { __ModuleLoader__: { load: (value: ClientEntry) => { entry = value } } },
      AbortController,
      setTimeout,
      clearTimeout,
      fetch,
      document: { body: { hasAttribute: () => false } },
    })
    expect(entry?.id).toBe(pkg.name)

    const createElement = (type: string, props: Record<string, unknown> | null, ...children: unknown[]): Element => ({
      type, props: props ?? {}, children,
    })
    const react = {
      createElement,
      useState: (initial: unknown) => [initial, () => {}],
      useEffect: () => {},
    }
    const module = entry!.factory((name: string) => {
      expect(name).toBe('react')
      return react
    })
    expect(module.inject).toEqual(expect.arrayContaining(['slots', 'locale']))

    const rows: { spec: Record<string, any>; component: (props: Record<string, unknown>) => Element }[] = []
    const namespaces: string[] = []
    const store = (snapshot: unknown) => ({ getSnapshot: () => snapshot, subscribe: () => () => {} })
    const uiSession = {
      adapter: { current: store({ key: 'session-1' }) },
      sessionStatus: store(new Map([['session-1', { running: false, pendingInteraction: false }]])),
    }
    const ctx = {
      locale: {
        register: (namespace: string) => { namespaces.push(namespace) },
        bind: () => (key: string) => `t:${key}`,
      },
      slots: {
        inject: (name: string, callback: () => unknown) => {
          expect(name).toBe('settings.section')
          return callback()
        },
        register: (spec: Record<string, any>, component: (props: Record<string, unknown>) => Element) => {
          rows.push({ spec, component })
          return () => {}
        },
      },
      effect: (fn: () => unknown) => fn(),
      inject: (dependencies: string[], callback: (scope: unknown) => void) => {
        if (dependencies.includes('uiSession')) callback({ uiSession })
      },
    }

    module.apply(ctx)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(namespaces).toContain('settings.xiaoqiu')
    expect(rows).toHaveLength(1)
    const [row] = rows
    expect(row.spec).toMatchObject({
      name: 'settings.section', id: 'xiaoqiu', order: 89, locale: 'settings.xiaoqiu',
    })
    expect(row.spec.label()).toBe('t:nav')
    const face = row.spec.inject() as { pet: { snapshot(): { available: boolean } } }
    expect(face.pet.snapshot().available).toBe(true)
    expect(fetch).toHaveBeenCalledWith('/api/v1/xiaoqiu/activity', expect.objectContaining({
      method: 'POST', headers: { 'X-Huaqiu-Xiaoqiu': 'idle light' },
    }))

    const findButton = (node: unknown): Element | undefined => {
      if (Array.isArray(node)) {
        for (const child of node) {
          const found = findButton(child)
          if (found) return found
        }
        return undefined
      }
      if (typeof node !== 'object' || node === null) return undefined
      const element = node as Element
      if (element.type === 'button' && element.props['aria-label'] === 'wake') return element
      for (const child of element.children ?? []) {
        const found = findButton(child)
        if (found) return found
      }
      return undefined
    }
    const button = findButton(row.component({ t: (key: string) => key, ...face }))
    expect(button).toBeDefined()
    await (button!.props.onClick as () => Promise<void>)()
    expect(fetch).toHaveBeenCalledWith('/api/v1/xiaoqiu/activity', expect.objectContaining({
      method: 'POST', headers: { 'X-Huaqiu-Xiaoqiu': 'wake' },
    }))
  })
})
