/**
 * A deliberate ZIP writer for tests.
 *
 * `createZip` from `@huaqiu/dsh-plugin-utils/huaqiu-upload` refuses traversal
 * and absolute names — which is right for production and useless for testing
 * that the reader refuses them too. This writer emits whatever the test asks
 * for, including the archives an attacker would send.
 */
import { createHash } from 'node:crypto'

export interface RawEntry {
  readonly name: string
  readonly data?: string | Uint8Array
  /** Unix mode bits placed in the upper half of the external attributes. */
  readonly mode?: number
  /** Set to emit a second identical name. */
  readonly duplicate?: boolean
}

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

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function bytesOf(data: string | Uint8Array | undefined): Uint8Array {
  if (data === undefined) return new Uint8Array(0)
  return typeof data === 'string' ? new TextEncoder().encode(data) : data
}

/** Build a STORE-mode ZIP from exactly the entries given, in order. */
export function rawZip(entries: readonly RawEntry[]): Buffer {
  const prepared: { name: Uint8Array; data: Uint8Array; crc: number; mode: number }[] = []
  for (const entry of entries) {
    const data = bytesOf(entry.data)
    const mode = entry.mode ?? 0o100644
    prepared.push({ name: new TextEncoder().encode(entry.name), data, crc: crc32(data), mode })
    if (entry.duplicate === true) {
      prepared.push({ name: new TextEncoder().encode(entry.name), data, crc: crc32(data), mode })
    }
  }

  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  const offsets: number[] = []
  let offset = 0

  for (const item of prepared) {
    const local = Buffer.alloc(30 + item.name.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x0021, 12)
    local.writeUInt32LE(item.crc, 14)
    local.writeUInt32LE(item.data.length, 18)
    local.writeUInt32LE(item.data.length, 22)
    local.writeUInt16LE(item.name.length, 26)
    local.writeUInt16LE(0, 28)
    Buffer.from(item.name).copy(local, 30)
    locals.push(local, Buffer.from(item.data))
    offsets.push(offset)
    offset += local.length + item.data.length
  }

  const centralStart = offset
  let centralSize = 0
  prepared.forEach((item, index) => {
    const central = Buffer.alloc(46 + item.name.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x0021, 14)
    central.writeUInt32LE(item.crc, 16)
    central.writeUInt32LE(item.data.length, 20)
    central.writeUInt32LE(item.data.length, 24)
    central.writeUInt16LE(item.name.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    // External attributes: the Unix mode lives in the high 16 bits.
    central.writeUInt32LE((item.mode << 16) >>> 0, 38)
    central.writeUInt32LE(offsets[index] as number, 42)
    Buffer.from(item.name).copy(central, 46)
    centrals.push(central)
    centralSize += central.length
  })

  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(prepared.length, 8)
  end.writeUInt16LE(prepared.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(centralStart, 16)

  return Buffer.concat([...locals, ...centrals, end])
}

/** The lower-case hex SHA-512 the marketplace contract uses. */
export function sha512Hex(bytes: Uint8Array): string {
  return createHash('sha512').update(bytes).digest('hex')
}

/**
 * A valid plugin artifact: `package.json` + the declared bundle patch + a
 * `lib/` entry, all inside one wrapper directory so the root detection path is
 * exercised too.
 */
export function pluginArtifact(options: {
  readonly name: string
  readonly version: string
  readonly root?: string
  readonly dsh?: string
  readonly extra?: readonly RawEntry[]
  readonly platforms?: readonly string[]
}): Buffer {
  const root = options.root ?? 'package'
  const manifest: Record<string, unknown> = {
    name: options.name,
    version: options.version,
    description: 'a fixture plugin',
    main: './lib/index.mjs',
    dsh: {
      bundle: {
        patch: './cordis.patch.yml',
        ...(options.platforms === undefined ? {} : { platforms: options.platforms }),
      },
      client: { platform: 'web' },
    },
    ...(options.dsh === undefined ? {} : { engines: { dsh: options.dsh } }),
  }
  const prefix = root === '' ? '' : `${root}/`
  return rawZip([
    { name: `${prefix}package.json`, data: JSON.stringify(manifest) },
    { name: `${prefix}cordis.patch.yml`, data: "- insert:\n    - id: fixture\n      name: '@fixture/plugin'\n" },
    { name: `${prefix}lib/index.mjs`, data: 'export const name = "fixture"\n' },
    ...(options.extra ?? []).map((entry) => ({ ...entry, name: `${prefix}${entry.name}` })),
  ])
}
