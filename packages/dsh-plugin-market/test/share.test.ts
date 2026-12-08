import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPackageService, ShareError, sha512Hex } from '../src/host/package-service'

let root: string

interface Fixture {
  readonly name?: string
  readonly version?: string
  readonly manifest?: Record<string, unknown>
  readonly files?: Record<string, string>
}

async function makePackage(fixture: Fixture = {}): Promise<string> {
  const dir = await mkdtemp(join(root, 'pkg-'))
  const manifest = fixture.manifest ?? {
    name: fixture.name ?? '@fixture/plugin',
    version: fixture.version ?? '1.0.0',
    description: 'fixture plugin',
    dsh: { bundle: { patch: './cordis.patch.yml' }, client: { platform: 'web' } },
  }
  await writeFile(join(dir, 'package.json'), JSON.stringify(manifest))
  const files: Record<string, string> = {
    'cordis.patch.yml': "- insert:\n    - id: fixture\n",
    'lib/index.mjs': 'export const name = "fixture"\n',
    'README.md': '# fixture\n',
    'src/source.ts': 'export const source = 1\n',
    'node_modules/dep/index.js': 'module.exports = 1\n',
    '.env.local': 'SECRET=1\n',
    'tsconfig.json': '{}\n',
    'lib/index.mjs.map': '{}\n',
    ...fixture.files,
  }
  for (const [path, content] of Object.entries(files)) {
    const target = join(dir, path)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, content)
  }
  return dir
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'hqpm-share-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('prepare', () => {
  it('packages the package as it is, minus dependencies and credentials', async () => {
    const dir = await makePackage()
    const service = createPackageService({ locatePackage: async () => dir })
    const prepared = await service.prepare('@fixture/plugin', '1.0.0')

    // Everything the publisher has, including `src/`, the source map and
    // `tsconfig.json`: the packager no longer guesses what the runtime needs,
    // because every guess it made dropped something the manifest declared.
    expect(prepared.preview.files).toEqual([
      'README.md',
      'cordis.patch.yml',
      'lib/index.mjs',
      'lib/index.mjs.map',
      'package.json',
      'src/source.ts',
      'tsconfig.json',
    ])
    const excluded = prepared.preview.excluded.join('\n')
    expect(excluded).toMatch(/node_modules\//)
    // Credentials never leave the machine, and the marketplace refuses them.
    expect(excluded).toMatch(/\.env\.local/)
    expect(prepared.preview.files.join(' ')).not.toMatch(/node_modules\//)
    expect(prepared.preview.files.join(' ')).not.toMatch(/\.env/)
    expect(prepared.preview.sha512).toMatch(/^[a-f0-9]{128}$/)
    expect(prepared.preview.fileCount).toBe(7)
    expect(prepared.preview.byteSize).toBe(prepared.archive.byteLength)
    expect(prepared.manifest).toMatchObject({ name: '@fixture/plugin', version: '1.0.0' })
  })

  it('produces the same bytes for the same package twice', async () => {
    const dir = await makePackage()
    const service = createPackageService({ locatePackage: async () => dir })
    const first = await service.prepare('@fixture/plugin', '1.0.0')
    const second = await service.prepare('@fixture/plugin', '1.0.0')
    expect(second.preview.sha512).toBe(first.preview.sha512)
    expect(sha512Hex(second.archive)).toBe(first.preview.sha512)
  })

  it('refuses a package that is not a DSH bundle', async () => {
    const dir = await makePackage({ manifest: { name: '@fixture/plugin', version: '1.0.0' } })
    const service = createPackageService({ locatePackage: async () => dir })
    await expect(service.prepare('@fixture/plugin', '1.0.0')).rejects.toMatchObject({ kind: 'invalid-package' })
  })

  it('refuses a package whose name does not match the installed bundle', async () => {
    const dir = await makePackage({ name: '@fixture/other' })
    const service = createPackageService({ locatePackage: async () => dir })
    await expect(service.prepare('@fixture/plugin', '1.0.0')).rejects.toThrow(/calls itself @fixture\/other/)
  })

  it('refuses a package whose declared version differs from the installed one', async () => {
    const dir = await makePackage({ version: '2.0.0' })
    const service = createPackageService({ locatePackage: async () => dir })
    await expect(service.prepare('@fixture/plugin', '1.0.0')).rejects.toThrow(/declares version 2\.0\.0/)
  })

  it('refuses when the declared patch file is not distributable', async () => {
    // The patch is declared but lives where nothing is ever shipped from, so the
    // artifact would arrive without the file its own manifest points at.
    const dir = await makePackage({
      manifest: {
        name: '@fixture/plugin',
        version: '1.0.0',
        dsh: { bundle: { patch: './node_modules/@fixture/core/patch.yml' } },
      },
    })
    const service = createPackageService({ locatePackage: async () => dir })
    await expect(service.prepare('@fixture/plugin', '1.0.0')).rejects.toThrow(/neither present nor distributable/)
  })

  it('ships a declared patch that lives outside the conventional roots', async () => {
    // A patch under scripts/ used to be dropped by the old allow-list, which then
    // refused the package for a file the publisher plainly meant to ship.
    const dir = await makePackage({
      manifest: {
        name: '@fixture/plugin',
        version: '1.0.0',
        dsh: { bundle: { patch: './scripts/patch.yml' } },
      },
      files: { 'scripts/patch.yml': '- insert: []\n' },
    })
    const service = createPackageService({ locatePackage: async () => dir })
    const prepared = await service.prepare('@fixture/plugin', '1.0.0')
    expect(prepared.preview.files).toContain('scripts/patch.yml')
  })

  it('refuses a symlink that resolves outside the package', async () => {
    const outside = join(root, 'outside.txt')
    await writeFile(outside, 'not mine')
    const dir = await makePackage()
    await symlink(outside, join(dir, 'lib/leak.mjs'))
    const service = createPackageService({ locatePackage: async () => dir })
    await expect(service.prepare('@fixture/plugin', '1.0.0')).rejects.toThrow(/symbolic link that resolves outside/)
  })

  it('refuses when there is no directory to package', async () => {
    const service = createPackageService({ locatePackage: async () => undefined })
    await expect(service.prepare('@fixture/plugin', '1.0.0')).rejects.toBeInstanceOf(ShareError)
  })

  it('refuses a package beyond the file limit', async () => {
    const dir = await makePackage()
    const service = createPackageService({ locatePackage: async () => dir, maxFiles: 2 })
    await expect(service.prepare('@fixture/plugin', '1.0.0')).rejects.toMatchObject({ kind: 'too-large' })
  })
})

describe('upload', () => {
  it('sends the archive through the injected transport with a deterministic name', async () => {
    const dir = await makePackage()
    const sent: { filename: string; bytes: Uint8Array }[] = []
    const service = createPackageService({
      locatePackage: async () => dir,
      upload: async (bytes, filename) => {
        sent.push({ filename, bytes })
        return { url: 'https://www.eda.cn/datastream/abc.zip' }
      },
    })
    const prepared = await service.prepare('@fixture/plugin', '1.0.0')
    const result = await service.upload(prepared)
    expect(result.url).toBe('https://www.eda.cn/datastream/abc.zip')
    expect(sent[0]?.filename).toBe('fixture-plugin-1.0.0.zip')
    expect(sent[0]?.bytes.byteLength).toBe(prepared.archive.byteLength)
  })

  it('uploads the artifact bytes unchanged, so the declared size and digest are true', async () => {
    // The default transport is the one production uses, and it is the one that
    // was wrong: it wrapped the finished archive in another ZIP, so the uploaded
    // object was `archive.byteLength + ~120` bytes and the marketplace refused
    // every share with "the artifact size does not match the submission".
    const dir = await makePackage()
    let uploaded: { filename: string; bytes: Uint8Array } | undefined
    const service = createPackageService({
      locatePackage: async () => dir,
      uploadFetch: (async (_url: unknown, init: RequestInit) => {
        const body = init.body as FormData
        const part = body.get('file') as File
        uploaded = { filename: part.name, bytes: new Uint8Array(await part.arrayBuffer()) }
        return new Response(
          JSON.stringify({ code: 200000, message: 'success', result: { url: 'https://file.eda.cn/web1/a.zip' } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }) as unknown as typeof fetch,
    })
    const prepared = await service.prepare('@fixture/plugin', '1.0.0')
    const result = await service.upload(prepared)

    expect(result.url).toBe('https://file.eda.cn/web1/a.zip')
    expect(uploaded?.filename).toBe('fixture-plugin-1.0.0.zip')
    expect(uploaded?.bytes.byteLength).toBe(prepared.archive.byteLength)
    expect(Buffer.from(uploaded?.bytes ?? new Uint8Array()).equals(Buffer.from(prepared.archive))).toBe(true)
    expect(sha512Hex(uploaded?.bytes ?? new Uint8Array())).toBe(prepared.preview.sha512)
    // A zip whose single entry is the archive itself would be larger by the
    // local + central headers and the file name; assert it is the archive.
    expect(Buffer.from(uploaded?.bytes ?? new Uint8Array()).readUInt32LE(0)).toBe(0x04034b50)
    expect(Buffer.from(uploaded?.bytes ?? new Uint8Array()).includes(Buffer.from('fixture-plugin-1.0.0.zip'))).toBe(false)
  })
})
