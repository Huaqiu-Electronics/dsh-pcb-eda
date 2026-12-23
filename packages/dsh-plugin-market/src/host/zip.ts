/**
 * ZIP reading and extraction for plugin artifacts.
 *
 * The marketplace already refused unsafe archives during review; this reader
 * refuses them *again*, because "the marketplace said it was fine" is not a
 * reason to trust bytes that just arrived over the network (spec §9: "The
 * marketplace's approval status does not remove the need for local archive
 * validation").
 *
 * Written on Node's own `zlib` and buffer primitives so every refusal below is
 * code this repository tests. Supported: STORE and DEFLATE entries, a single
 * package root, no ZIP64, no encryption, no symlinks.
 *
 * @module @huaqiu/dsh-plugin-market/host/zip
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { inflateRawSync } from 'node:zlib'

export interface ZipLimits {
  readonly maxEntries: number
  readonly maxExpandedBytes: number
  readonly maxCompressionRatio: number
}

export interface ZipEntry {
  /** Normalized POSIX path inside the archive. */
  readonly path: string
  readonly size: number
  readonly compressedSize: number
  /** 0 = STORE, 8 = DEFLATE. */
  readonly method: number
  readonly crc32: number
  readonly externalAttributes: number
  readonly localHeaderOffset: number
  readonly isDirectory: boolean
}

export interface ZipArchive {
  readonly entries: readonly ZipEntry[]
  /** The package root inside the archive (`''` for a flat archive). */
  readonly root: string
  readonly expandedBytes: number
  readonly bytes: Buffer
}

/** An artifact or archive that must not be installed. */
export class UnsafeArchiveError extends Error {
  override readonly name = 'UnsafeArchiveError'
}

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50
const ZIP64_EOCD_SIGNATURE = 0x06064b50
const UNIX_FILE_TYPE_MASK = 0o170000
const UNIX_SYMLINK = 0o120000
const UNIX_DIRECTORY = 0o040000
const UNIX_REGULAR = 0o100000

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[index] = value >>> 0
  }
  return table
})()

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** Normalize an entry name, refusing anything that could escape an extraction root. */
export function normalizeZipPath(name: string): string {
  const unified = name.replace(/\\/g, '/')
  if (unified.trim() === '') throw new UnsafeArchiveError('the archive contains an entry with an empty name')
  if (unified.startsWith('/')) throw new UnsafeArchiveError(`the archive contains an absolute path: ${name}`)
  if (/^[A-Za-z]:/.test(unified)) throw new UnsafeArchiveError(`the archive contains a drive-letter path: ${name}`)
  if (unified.includes('\0')) throw new UnsafeArchiveError('the archive contains a path with a NUL byte')
  const segments = unified.split('/').filter((segment) => segment !== '' && segment !== '.')
  if (segments.some((segment) => segment === '..')) {
    throw new UnsafeArchiveError(`the archive contains a path traversal segment: ${name}`)
  }
  if (segments.length === 0) throw new UnsafeArchiveError('the archive contains an entry with an empty name')
  return segments.join('/')
}

function findEndOfCentralDirectory(bytes: Buffer): number {
  const minimum = 22
  const start = Math.max(0, bytes.length - minimum - 0xffff)
  for (let offset = bytes.length - minimum; offset >= start; offset -= 1) {
    if (bytes.readUInt32LE(offset) === EOCD_SIGNATURE) return offset
  }
  throw new UnsafeArchiveError('the artifact is not a ZIP archive')
}

/**
 * Determine the package root.
 *
 * The root is where `package.json` lives: the top level, or exactly one wrapper
 * directory. Anything deeper, ambiguous, or with entries outside it is refused.
 */
function detectRoot(entries: readonly ZipEntry[]): string {
  const files = entries.filter((entry) => !entry.isDirectory)
  if (files.length === 0) throw new UnsafeArchiveError('the archive contains no files')
  const manifests = files
    .map((entry) => entry.path.split('/'))
    .filter((segments) => segments[segments.length - 1] === 'package.json')
  if (manifests.some((segments) => segments.length > 2)) {
    throw new UnsafeArchiveError('the package manifest is nested more deeply than one directory')
  }
  const atTop = manifests.some((segments) => segments.length === 1)
  const nested = manifests.filter((segments) => segments.length === 2)
  if (!atTop && nested.length > 1) {
    throw new UnsafeArchiveError('the archive contains more than one package root')
  }
  const root = atTop ? '' : nested.length === 1 ? (nested[0]?.[0] as string) : ''
  if (root !== '') {
    const outside = files.find((entry) => !entry.path.startsWith(`${root}/`))
    if (outside !== undefined) {
      throw new UnsafeArchiveError(`the archive contains an entry outside the package root: ${outside.path}`)
    }
  }
  return root
}

/**
 * Determine the package root from `huaqiu-market.json` (plugins and skills):
 * the root is the top level, or exactly one wrapper directory.
 */
function detectMarketRoot(entries: readonly ZipEntry[]): string {
  const files = entries.filter((entry) => !entry.isDirectory)
  if (files.length === 0) throw new UnsafeArchiveError('the archive contains no files')
  const markets = files
    .map((entry) => entry.path.split('/'))
    .filter((segments) => segments[segments.length - 1] === 'huaqiu-market.json')
  if (markets.length === 0) throw new UnsafeArchiveError('the archive contains no huaqiu-market.json')
  if (markets.length > 1) throw new UnsafeArchiveError('the archive contains more than one huaqiu-market.json')
  const segments = markets[0] as string[]
  if (segments.length > 2) {
    throw new UnsafeArchiveError('huaqiu-market.json is nested more than one directory deep')
  }
  const root = segments.length === 2 ? (segments[0] as string) : ''
  if (root !== '') {
    const outside = files.find((entry) => !entry.path.startsWith(`${root}/`))
    if (outside !== undefined) {
      throw new UnsafeArchiveError(`the archive contains an entry outside the package root: ${outside.path}`)
    }
  }
  return root
}

export interface ZipReadOptions {
  /** Which marker determines the archive root. Defaults to the plugin rule. */
  readonly rootFrom?: 'package' | 'market'
}

/**
 * Read and validate an archive's central directory.
 *
 * @param bytes - the complete archive.
 * @param limits - count, size and ratio bounds.
 * @param options - root detection rule (`package.json` for plugins,
 *   `huaqiu-market.json` for skills).
 * @throws UnsafeArchiveError for every structural refusal.
 */
export function readZip(bytes: Buffer, limits: ZipLimits, options: ZipReadOptions = {}): ZipArchive {
  if (bytes.length < 22) throw new UnsafeArchiveError('the artifact is not a ZIP archive')
  const eocd = findEndOfCentralDirectory(bytes)
  const entryCount = bytes.readUInt16LE(eocd + 10)
  const directorySize = bytes.readUInt32LE(eocd + 12)
  const directoryOffset = bytes.readUInt32LE(eocd + 16)
  if (entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw new UnsafeArchiveError('ZIP64 archives are not supported')
  }
  if (entryCount === 0) throw new UnsafeArchiveError('the archive is empty')
  if (entryCount > limits.maxEntries) {
    throw new UnsafeArchiveError(`the archive contains too many entries: ${entryCount}`)
  }
  if (directoryOffset + directorySize > bytes.length) {
    throw new UnsafeArchiveError('the archive directory is truncated')
  }
  if (bytes.readUInt32LE(directoryOffset) === ZIP64_EOCD_SIGNATURE) {
    throw new UnsafeArchiveError('ZIP64 archives are not supported')
  }

  const entries: ZipEntry[] = []
  const seen = new Set<string>()
  let expandedBytes = 0
  let cursor = directoryOffset

  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > bytes.length || bytes.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) {
      throw new UnsafeArchiveError('the archive directory is malformed')
    }
    const flags = bytes.readUInt16LE(cursor + 8)
    const method = bytes.readUInt16LE(cursor + 10)
    const time = bytes.readUInt16LE(cursor + 12)
    const date = bytes.readUInt16LE(cursor + 14)
    const crc = bytes.readUInt32LE(cursor + 16)
    const compressedSize = bytes.readUInt32LE(cursor + 20)
    const size = bytes.readUInt32LE(cursor + 24)
    const nameLength = bytes.readUInt16LE(cursor + 28)
    const extraLength = bytes.readUInt16LE(cursor + 30)
    const commentLength = bytes.readUInt16LE(cursor + 32)
    const externalAttributes = bytes.readUInt32LE(cursor + 38)
    const localHeaderOffset = bytes.readUInt32LE(cursor + 42)
    const rawName = bytes.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8')

    if ((flags & 0x1) !== 0) throw new UnsafeArchiveError(`encrypted archive entry: ${rawName}`)
    if (method !== 0 && method !== 8) {
      throw new UnsafeArchiveError(`unsupported compression method ${method} for ${rawName}`)
    }
    if (compressedSize === 0xffffffff || size === 0xffffffff || localHeaderOffset === 0xffffffff) {
      throw new UnsafeArchiveError('ZIP64 archives are not supported')
    }

    const path = normalizeZipPath(rawName)
    const fileType = (externalAttributes >>> 16) & UNIX_FILE_TYPE_MASK
    const isDirectory = rawName.endsWith('/') || fileType === UNIX_DIRECTORY
    if (fileType === UNIX_SYMLINK) throw new UnsafeArchiveError(`the archive contains a symbolic link: ${rawName}`)
    if (!isDirectory && fileType !== 0 && fileType !== UNIX_REGULAR) {
      throw new UnsafeArchiveError(`the archive contains an unsupported entry type: ${rawName}`)
    }

    const key = isDirectory ? `${path}/` : path
    if (seen.has(key)) throw new UnsafeArchiveError(`the archive contains duplicate entries: ${path}`)
    seen.add(key)

    if (!isDirectory) {
      expandedBytes += size
      if (expandedBytes > limits.maxExpandedBytes) {
        throw new UnsafeArchiveError('the archive expands beyond the permitted size')
      }
      if (size > 0) {
        const ratio = compressedSize === 0 ? Number.POSITIVE_INFINITY : size / compressedSize
        if (ratio > limits.maxCompressionRatio) {
          throw new UnsafeArchiveError(`the archive entry exceeds the permitted compression ratio: ${path}`)
        }
      }
    }

    // `time`/`date` are read to keep the header offsets honest; extraction uses
    // the current time so a restored file is never dated in 1980.
    void time
    void date

    entries.push({
      path,
      size,
      compressedSize,
      method,
      crc32: crc,
      externalAttributes,
      localHeaderOffset,
      isDirectory,
    })
    cursor += 46 + nameLength + extraLength + commentLength
  }

  const root = options.rootFrom === 'market' ? detectMarketRoot(entries) : detectRoot(entries)
  return { entries, root, expandedBytes, bytes }
}

/** Read one entry's bytes, inflating DEFLATE entries and verifying its CRC. */
export function readEntryData(archive: ZipArchive, entry: ZipEntry): Buffer {
  if (entry.isDirectory) return Buffer.alloc(0)
  const { bytes } = archive
  const offset = entry.localHeaderOffset
  if (offset + 30 > bytes.length || bytes.readUInt32LE(offset) !== LOCAL_SIGNATURE) {
    throw new UnsafeArchiveError(`the archive entry header is malformed: ${entry.path}`)
  }
  const nameLength = bytes.readUInt16LE(offset + 26)
  const extraLength = bytes.readUInt16LE(offset + 28)
  const start = offset + 30 + nameLength + extraLength
  const end = start + entry.compressedSize
  if (end > bytes.length) throw new UnsafeArchiveError(`the archive entry is truncated: ${entry.path}`)
  const raw = bytes.subarray(start, end)
  let data: Buffer
  if (entry.method === 0) {
    data = Buffer.from(raw)
  } else {
    try {
      data = inflateRawSync(raw, { maxOutputLength: Math.max(entry.size, 1) })
    } catch {
      throw new UnsafeArchiveError(`the archive entry could not be decompressed: ${entry.path}`)
    }
  }
  if (data.length !== entry.size) {
    throw new UnsafeArchiveError(`the archive entry size does not match its directory record: ${entry.path}`)
  }
  if (crc32(data) !== entry.crc32) {
    throw new UnsafeArchiveError(`the archive entry failed its checksum: ${entry.path}`)
  }
  return data
}

/** One file the extractor wrote, as a path relative to the destination. */
export interface ExtractedFile {
  readonly path: string
  readonly size: number
}

/**
 * Extract every file entry under `destination`.
 *
 * Every destination path is verified to stay inside `destination` *after*
 * resolution, so a manipulated archive cannot write outside it even if the name
 * passed normalization.
 *
 * @param archive - a validated archive.
 * @param destination - an existing, empty directory.
 * @param root - strip this archive root prefix; defaults to the detected root.
 * @returns the files written, relative to `destination`.
 */
export async function extractZip(
  archive: ZipArchive,
  destination: string,
  options: { root?: string } = {},
): Promise<ExtractedFile[]> {
  const root = options.root ?? archive.root
  const base = resolve(destination)
  const written: ExtractedFile[] = []

  for (const entry of archive.entries) {
    if (entry.isDirectory) continue
    const relative = root === '' ? entry.path : entry.path.slice(root.length + 1)
    if (relative === '' || relative.startsWith('/')) {
      throw new UnsafeArchiveError(`the archive entry is outside the package root: ${entry.path}`)
    }
    const target = resolve(base, ...relative.split('/'))
    if (target !== base && !target.startsWith(`${base}${sep}`)) {
      throw new UnsafeArchiveError(`the archive entry escapes the extraction root: ${entry.path}`)
    }
    const data = readEntryData(archive, entry)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, data, { mode: 0o644 })
    written.push({ path: relative, size: data.length })
  }

  if (written.length === 0) throw new UnsafeArchiveError('the archive contains no files')
  return written
}

/** Build the absolute path of an archive-relative file inside `directory`. */
export function archivePath(directory: string, relativePath: string): string {
  return join(directory, ...relativePath.split('/'))
}
