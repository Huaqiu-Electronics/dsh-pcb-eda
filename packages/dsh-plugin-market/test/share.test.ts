import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  artifactFilename,
  createPackageService,
  MARKET_METADATA_FILENAME,
  ShareError,
  sha512Hex,
} from '../src/host/package-service'
import { readEntryData, readZip } from '../src/host/zip'

const ZIP_LIMITS = { maxEntries: 500, maxExpandedBytes: 10 * 1024 * 1024, maxCompressionRatio: 5000 }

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
    engines: { dsh: '>=0.8.0' },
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

async function makeSkill(dirName: string, files: Record<string, string> = {}): Promise<{ homeRoot: string; skillDir: string }> {
  const homeRoot = await mkdtemp(join(root, 'home-'))
  const skillDir = join(homeRoot, 'skills', dirName)
  await mkdir(skillDir, { recursive: true })
  const defaults: Record<string, string> = {
    'SKILL.md': `---\nname: ${dirName}\ndescription: A test skill\nversion: 1.0.0\n---\n\n# ${dirName}\n`,
    'README.md': '# readme\n',
    'references/guide.md': '# guide\n',
    '.huaqiu-market.json': JSON.stringify({
      schemaVersion: 1,
      name: dirName,
      version: '1.0.0',
      managedBy: 'huaqiu-plugin-market',
    }),
    ...files,
  }
  for (const [path, content] of Object.entries(defaults)) {
    const target = join(skillDir, path)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, content)
  }
  return { homeRoot, skillDir }
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'hqpm-share-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('artifactFilename', () => {
  it('flattens scoped names and appends the version', () => {
    expect(artifactFilename('@fixture/plugin', '1.2.3')).toBe('fixture-plugin-1.2.3.zip')
    expect(artifactFilename('plain', '0.1.0')).toBe('plain-0.1.0.zip')
  })
})

describe('prepare plugin', () => {
  it('packages the plugin, injects the market metadata and strips local state and credentials', async () => {
    const dir = await makePackage()
    const service = createPackageService({ locatePlugin: async () => dir, homeRoot: root })
    const prepared = await service.prepare('plugin', '@fixture/plugin', '1.0.0')

    expect(prepared.type).toBe('plugin')
    expect(prepared.preview.files).toEqual([
      'README.md',
      'cordis.patch.yml',
      MARKET_METADATA_FILENAME,
      'lib/index.mjs',
      'lib/index.mjs.map',
      'package.json',
      'src/source.ts',
      'tsconfig.json',
    ])
    const excluded = prepared.preview.excluded.join('\n')
    expect(excluded).toMatch(/node_modules\//)
    expect(excluded).toMatch(/\.env\.local/)
    expect(prepared.preview.files.join(' ')).not.toMatch(/node_modules\//)
    expect(prepared.preview.files.join(' ')).not.toMatch(/\.env/)
    expect(prepared.preview.sha512).toMatch(/^[a-f0-9]{128}$/)
    expect(prepared.preview.fileCount).toBe(8)
    expect(prepared.preview.byteSize).toBe(prepared.archive.byteLength)
    expect(prepared.preview.market).toEqual({
      schemaVersion: 1,
      type: 'plugin',
      name: '@fixture/plugin',
      version: '1.0.0',
    })
    expect(prepared.compatibility).toEqual({ dsh: '>=0.8.0' })
    expect(prepared.manifest).toMatchObject({ name: '@fixture/plugin', version: '1.0.0' })
    expect(prepared.preview.notices?.some((notice) => notice.code === 'notice.skippedLocalState')).toBe(true)

    const archive = readZip(Buffer.from(prepared.archive), ZIP_LIMITS)
    const market = archive.entries.find((entry) => entry.path === MARKET_METADATA_FILENAME)
    expect(market).toBeDefined()
  })

  it('packages a locally linked @huaqiu plugin while excluding credentials, dev config and VCS state', async () => {
    const dir = await makePackage({
      name: '@huaqiu/gerber-exporter',
      version: '0.9.0',
      files: {
        '.git/config': '[remote "origin"]\nurl = git@example.com:acme/gerber.git\n',
        '.npmrc': '//registry.example.com/:_authToken=secret\n',
        '.env': 'API_TOKEN=secret\n',
        'lib/index.mjs': 'export const buildOutput = true\n',
      },
    })
    const service = createPackageService({ locatePlugin: async () => dir, homeRoot: root })
    const prepared = await service.prepare('plugin', '@huaqiu/gerber-exporter', '0.9.0')

    expect(prepared.preview.market).toEqual({
      schemaVersion: 1,
      type: 'plugin',
      name: '@huaqiu/gerber-exporter',
      version: '0.9.0',
    })
    expect(prepared.preview.files).toContain('lib/index.mjs')
    expect(prepared.preview.files).toContain('package.json')
    const files = prepared.preview.files.join(' ')
    expect(files).not.toMatch(/(^|\/)\.git\//)
    expect(files).not.toMatch(/(^|\/)\.env/)
    expect(files).not.toMatch(/(^|\/)\.npmrc/)
    expect(files).not.toMatch(/node_modules\//)
  })

  it('produces the same bytes for the same package twice', async () => {
    const dir = await makePackage()
    const service = createPackageService({ locatePlugin: async () => dir, homeRoot: root })
    const first = await service.prepare('plugin', '@fixture/plugin', '1.0.0')
    const second = await service.prepare('plugin', '@fixture/plugin', '1.0.0')
    expect(second.preview.sha512).toBe(first.preview.sha512)
    expect(sha512Hex(second.archive)).toBe(first.preview.sha512)
  })

  it('replaces a pre-existing root huaqiu-market.json with the injected one', async () => {
    const dir = await makePackage({
      files: { [MARKET_METADATA_FILENAME]: JSON.stringify({ forged: true }) },
    })
    const service = createPackageService({ locatePlugin: async () => dir, homeRoot: root })
    const prepared = await service.prepare('plugin', '@fixture/plugin', '1.0.0')
    expect(prepared.preview.excluded).toContain(MARKET_METADATA_FILENAME)
    const archive = readZip(Buffer.from(prepared.archive), ZIP_LIMITS)
    const entry = archive.entries.find((item) => item.path === MARKET_METADATA_FILENAME)
    expect(entry).toBeDefined()
    const injected = archive.entries.find((item) => item.path === MARKET_METADATA_FILENAME)
    expect(injected).toBeDefined()
    const text = readEntryData(archive, injected as (typeof archive.entries)[number]).toString('utf8')
    expect(JSON.parse(text)).toEqual({ schemaVersion: 1, type: 'plugin', name: '@fixture/plugin', version: '1.0.0' })
  })

  it('refuses a package that is not a DSH bundle', async () => {
    const dir = await makePackage({ manifest: { name: '@fixture/plugin', version: '1.0.0' } })
    const service = createPackageService({ locatePlugin: async () => dir, homeRoot: root })
    await expect(service.prepare('plugin', '@fixture/plugin', '1.0.0')).rejects.toMatchObject({ kind: 'invalid-package' })
  })

  it('refuses a package whose name does not match the installed bundle', async () => {
    const dir = await makePackage({ name: '@fixture/other' })
    const service = createPackageService({ locatePlugin: async () => dir, homeRoot: root })
    await expect(service.prepare('plugin', '@fixture/plugin', '1.0.0')).rejects.toThrow(/calls itself @fixture\/other/)
  })

  it('refuses a package whose declared version differs from the installed one', async () => {
    const dir = await makePackage({ version: '2.0.0' })
    const service = createPackageService({ locatePlugin: async () => dir, homeRoot: root })
    await expect(service.prepare('plugin', '@fixture/plugin', '1.0.0')).rejects.toThrow(/declares version 2\.0\.0/)
  })

  it('refuses when the declared patch file is not distributable', async () => {
    const dir = await makePackage({
      manifest: {
        name: '@fixture/plugin',
        version: '1.0.0',
        dsh: { bundle: { patch: './node_modules/@fixture/core/patch.yml' } },
      },
    })
    const service = createPackageService({ locatePlugin: async () => dir, homeRoot: root })
    await expect(service.prepare('plugin', '@fixture/plugin', '1.0.0')).rejects.toThrow(/neither present nor distributable/)
  })

  it('ships a declared patch that lives outside the conventional roots', async () => {
    const dir = await makePackage({
      manifest: {
        name: '@fixture/plugin',
        version: '1.0.0',
        dsh: { bundle: { patch: './scripts/patch.yml' } },
      },
      files: { 'scripts/patch.yml': '- insert: []\n' },
    })
    const service = createPackageService({ locatePlugin: async () => dir, homeRoot: root })
    const prepared = await service.prepare('plugin', '@fixture/plugin', '1.0.0')
    expect(prepared.preview.files).toContain('scripts/patch.yml')
  })

  it('refuses a symlink that resolves outside the package', async () => {
    const outside = join(root, 'outside.txt')
    await writeFile(outside, 'not mine')
    const dir = await makePackage()
    await symlink(outside, join(dir, 'lib/leak.mjs'))
    const service = createPackageService({ locatePlugin: async () => dir, homeRoot: root })
    await expect(service.prepare('plugin', '@fixture/plugin', '1.0.0')).rejects.toThrow(/symbolic link that resolves outside/)
  })

  it('refuses when there is no directory to package', async () => {
    const service = createPackageService({ locatePlugin: async () => undefined, homeRoot: root })
    await expect(service.prepare('plugin', '@fixture/plugin', '1.0.0')).rejects.toBeInstanceOf(ShareError)
    await expect(service.prepare('plugin', '@fixture/plugin', '1.0.0')).rejects.toMatchObject({
      kind: 'unresolved',
      artifactType: 'plugin',
    })
  })

  it('refuses a package beyond the file limit', async () => {
    const dir = await makePackage()
    const service = createPackageService({ locatePlugin: async () => dir, homeRoot: root, maxFiles: 2 })
    await expect(service.prepare('plugin', '@fixture/plugin', '1.0.0')).rejects.toMatchObject({ kind: 'too-large' })
  })
})

describe('prepare skill', () => {
  it('repackages the skill directory under a root huaqiu-market.json and excludes the marker', async () => {
    const { homeRoot } = await makeSkill('demo-skill')
    const service = createPackageService({ locatePlugin: async () => undefined, homeRoot })
    const prepared = await service.prepare('skill', 'demo-skill', '0.2.0')

    expect(prepared.type).toBe('skill')
    expect(prepared.preview.files).toEqual([
      'demo-skill/README.md',
      'demo-skill/SKILL.md',
      'demo-skill/references/guide.md',
      MARKET_METADATA_FILENAME,
    ])
    expect(prepared.preview.excluded).toContain('.huaqiu-market.json')
    expect(prepared.preview.market).toEqual({
      schemaVersion: 1,
      type: 'skill',
      name: 'demo-skill',
      version: '0.2.0',
    })
    expect(prepared.manifest).toMatchObject({
      name: 'demo-skill',
      description: 'A test skill',
      version: '1.0.0',
      directory: 'demo-skill',
    })
    expect(prepared.compatibility).toEqual({})
    expect(prepared.preview.notices?.some((notice) => notice.code === 'notice.excludedMarker')).toBe(true)
    expect(prepared.preview.files.join(' ')).not.toMatch(/\.huaqiu-market\.json/)
  })

  it('refuses an invalid skill name and a missing skill directory', async () => {
    const { homeRoot } = await makeSkill('demo-skill')
    const service = createPackageService({ locatePlugin: async () => undefined, homeRoot })
    await expect(service.prepare('skill', 'Not_A_Skill', '0.1.0')).rejects.toMatchObject({ kind: 'invalid-skill' })
    await expect(service.prepare('skill', 'missing-skill', '0.1.0')).rejects.toMatchObject({ kind: 'unresolved' })
  })

  it('refuses a skill directory without valid frontmatter', async () => {
    const { homeRoot } = await makeSkill('bad-skill', { 'SKILL.md': '# no frontmatter\n' })
    const service = createPackageService({ locatePlugin: async () => undefined, homeRoot })
    await expect(service.prepare('skill', 'bad-skill', '0.1.0')).rejects.toMatchObject({ kind: 'invalid-skill' })
  })

  it('packages a skill from a resolved directory outside the user DSH root', async () => {
    const { skillDir } = await makeSkill('agent-skill')
    const service = createPackageService({
      locatePlugin: async () => undefined,
      locateSkill: async (name) => (name === 'agent-skill' ? skillDir : null),
      homeRoot: root,
    })
    const prepared = await service.prepare('skill', 'agent-skill', '0.3.0')
    expect(prepared.sourceDir).toBe(skillDir)
    expect(prepared.preview.files).toContain('agent-skill/SKILL.md')
    await expect(service.prepare('skill', 'missing-skill', '0.3.0'))
      .rejects.toMatchObject({ kind: 'unresolved', artifactType: 'skill' })
  })

  it('reads a real file to confirm the archive is a readable zip', async () => {
    const dir = await makePackage()
    const service = createPackageService({ locatePlugin: async () => dir, homeRoot: root })
    const prepared = await service.prepare('plugin', '@fixture/plugin', '1.0.0')
    const parsed = readZip(Buffer.from(prepared.archive), ZIP_LIMITS)
    expect(parsed.entries.map((entry) => entry.path)).toEqual(prepared.preview.files)
    const pkg = parsed.entries.find((entry) => entry.path === 'package.json')
    const raw = await readFile(join(dir, 'package.json'), 'utf8')
    expect(raw).toContain('@fixture/plugin')
    expect(pkg).toBeDefined()
  })
})
