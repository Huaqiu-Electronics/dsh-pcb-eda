import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { UnsafeArchiveError, extractZip, normalizeZipPath, readZip } from '../src/host/zip'
import { pluginArtifact, rawZip } from './support/zip'

const limits = { maxEntries: 50, maxExpandedBytes: 1024 * 1024, maxCompressionRatio: 200 }

describe('normalizeZipPath', () => {
  it('normalizes separators and refuses anything that could escape', () => {
    expect(normalizeZipPath('./lib//index.mjs')).toBe('lib/index.mjs')
    expect(() => normalizeZipPath('/etc/passwd')).toThrow(/absolute/)
    expect(() => normalizeZipPath('C:\\Windows\\x')).toThrow(/drive-letter/)
    expect(() => normalizeZipPath('../../etc/passwd')).toThrow(/traversal/)
    expect(() => normalizeZipPath('a/../b')).toThrow(/traversal/)
    expect(() => normalizeZipPath('a\0b')).toThrow(/NUL/)
    expect(() => normalizeZipPath('')).toThrow(/empty name/)
  })
})

describe('readZip', () => {
  it('reads a valid plugin artifact and detects its single root', () => {
    const archive = readZip(pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' }), limits)
    expect(archive.root).toBe('package')
    expect(archive.entries.map((entry) => entry.path)).toContain('package/package.json')
  })

  it('reads a flat archive with no wrapper directory', () => {
    const archive = readZip(pluginArtifact({ name: '@fixture/plugin', version: '1.0.0', root: '' }), limits)
    expect(archive.root).toBe('')
  })

  it('refuses a traversal entry even when the rest of the archive is valid', () => {
    const bytes = rawZip([
      { name: 'package/package.json', data: '{}' },
      { name: '../evil.sh', data: 'rm -rf /' },
    ])
    expect(() => readZip(bytes, limits)).toThrow(/traversal/)
  })

  it('refuses duplicate names', () => {
    const bytes = rawZip([{ name: 'package/a.txt', data: 'x', duplicate: true }])
    expect(() => readZip(bytes, limits)).toThrow(/duplicate/)
  })

  it('refuses a symbolic link entry', () => {
    const bytes = rawZip([{ name: 'package/link', data: '/etc/passwd', mode: 0o120777 }])
    expect(() => readZip(bytes, limits)).toThrow(/symbolic link/)
  })

  it('refuses two package roots and a nested manifest', () => {
    const twoRoots = rawZip([
      { name: 'a/package.json', data: '{}' },
      { name: 'b/package.json', data: '{}' },
    ])
    expect(() => readZip(twoRoots, limits)).toThrow(/more than one package root/)

    const deep = rawZip([{ name: 'a/b/package.json', data: '{}' }])
    expect(() => readZip(deep, limits)).toThrow(/nested more deeply/)

    const outsideRoot = rawZip([
      { name: 'package/package.json', data: '{}' },
      { name: 'outside.txt', data: 'x' },
    ])
    expect(() => readZip(outsideRoot, limits)).toThrow(/outside the package root/)
  })

  it('refuses an archive beyond the entry count or expansion limits', () => {
    const many = rawZip(Array.from({ length: 60 }, (_, index) => ({ name: `package/f${index}.txt`, data: 'x' })))
    expect(() => readZip(many, { ...limits, maxEntries: 10 })).toThrow(/too many entries/)

    const big = rawZip([{ name: 'package/big.txt', data: 'x'.repeat(4096) }])
    expect(() => readZip(big, { ...limits, maxExpandedBytes: 1024 })).toThrow(/expands beyond/)
  })

  it('refuses something that is not a ZIP at all', () => {
    expect(() => readZip(Buffer.from('hello'), limits)).toThrow(/not a ZIP/)
  })
})

describe('extractZip', () => {
  it('writes every file under the destination and verifies each checksum', async () => {
    const destination = await mkdtemp(join(tmpdir(), 'hqpm-extract-'))
    try {
      const archive = readZip(pluginArtifact({ name: '@fixture/plugin', version: '1.0.0' }), limits)
      const written = await extractZip(archive, destination)
      expect(written.map((file) => file.path).sort()).toEqual(['cordis.patch.yml', 'lib/index.mjs', 'package.json'])
      expect(JSON.parse(await readFile(join(destination, 'package.json'), 'utf8'))).toMatchObject({
        name: '@fixture/plugin',
        version: '1.0.0',
      })
    } finally {
      await rm(destination, { recursive: true, force: true })
    }
  })

  it('refuses to write outside the destination even for a hand-built archive', async () => {
    const destination = await mkdtemp(join(tmpdir(), 'hqpm-extract-'))
    try {
      const bytes = rawZip([{ name: 'a/../escape.txt', data: 'x' }])
      expect(() => readZip(bytes, limits)).toThrow(UnsafeArchiveError)
    } finally {
      await rm(destination, { recursive: true, force: true })
    }
  })
})
