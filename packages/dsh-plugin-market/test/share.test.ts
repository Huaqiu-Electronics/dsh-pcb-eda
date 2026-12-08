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
  it('packages the distributable allow-list and nothing else', async () => {
    const dir = await makePackage()
    const service = createPackageService({ locatePackage: async () => dir })
    const prepared = await service.prepare('@fixture/plugin', '1.0.0')

    expect(prepared.preview.files).toEqual(['README.md', 'cordis.patch.yml', 'lib/index.mjs', 'package.json'])
    expect(prepared.preview.excluded.join('\n')).toMatch(/node_modules\//)
    expect(prepared.preview.excluded.join('\n')).toMatch(/src\//)
    expect(prepared.preview.files.join(' ')).not.toMatch(/src\//)
    expect(prepared.preview.files.join(' ')).not.toMatch(/\.env/)
    expect(prepared.preview.sha512).toMatch(/^[a-f0-9]{128}$/)
    expect(prepared.preview.fileCount).toBe(4)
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
    const dir = await makePackage({
      manifest: {
        name: '@fixture/plugin',
        version: '1.0.0',
        dsh: { bundle: { patch: './scripts/patch.yml' } },
      },
      files: { 'scripts/patch.yml': '- insert: []\n' },
    })
    const service = createPackageService({ locatePackage: async () => dir })
    await expect(service.prepare('@fixture/plugin', '1.0.0')).rejects.toThrow(/neither present nor distributable/)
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
})
