/**
 * Huaqiu EDA datastream upload: a reusable Host-side client for
 * `POST https://www.eda.cn/openapi/datastream/upload`.
 *
 * Contract established from the three existing HQ EDA call sites and from
 * read-only probes of the live endpoint (December 2026):
 *
 * - The endpoint accepts POST only. A browser `fetch` with `multipart/form-data`
 *   depends on CORS preflight, so call this from a DSH Host/backend, not a client
 *   plugin (the preflight is reflected, but the established product pattern is
 *   a server proxy).
 * - One multipart part named `file` carries the archive; the observed filename
 *   is `<project>.zip` with content type `application/zip`.
 * - **HTTP 200 does not mean success.** Business failures come back as
 *   `{ code, message, result: null }`; `code === 200000` with a `result.url`
 *   is the success envelope. A malformed multipart request instead returns a
 *   plain Spring `400` document, also with HTTP 200 impossible to rely on.
 * - The service filters by **filename suffix** (case-insensitive, multi-dot
 *   names use the last suffix) and ignores MIME type and bytes. DSH source
 *   (`.js`, `.mjs`, `.d.mts`, `.yml`) and npm tarballs (`.tgz`, `.tar`) are
 *   rejected with business code `50000`; see {@link HUAQIU_UPLOAD_ACCEPTED_SUFFIXES}.
 *
 * The ZIP writer here is dependency-free and uses the STORE method. Callers
 * who need deflate can build bytes with their own library and pass them to
 * {@link uploadArchive}; both routes end in the same upload call.
 *
 * @module @huaqiu/dsh-plugin-utils/huaqiu-upload
 */

/** The datastream endpoint used by HQ EDA's KiCad project sharing. */
export const HUAQIU_DATASTREAM_UPLOAD_URL = 'https://www.eda.cn/openapi/datastream/upload'

/** Business code the endpoint uses for success, even on HTTP 200. */
export const HUAQIU_UPLOAD_SUCCESS_CODE = 200000

/**
 * Suffixes the live endpoint accepted on 2026-12-08, matched case-insensitively
 * against the **filename**, not the MIME type or the bytes. Identical bytes are
 * deduplicated by the service, so the suffix on the returned URL reflects the
 * first upload of that content.
 *
 * This is observational, not a contract: the server owns the allow-list. Use
 * {@link isAcceptedHuaqiuUploadFilename} for UI preflight only; the upload call
 * deliberately does not reject a filename locally.
 */
export const HUAQIU_UPLOAD_ACCEPTED_SUFFIXES: readonly string[] = Object.freeze([
  'zip', 'gz', 'json', 'png', 'jpg', 'jpeg', 'gif',
  'txt', 'csv', 'pdf', 'docx', 'xlsx', '7z', 'rar', 'mp4',
])

/** Lower-case suffix of a filename, or `undefined` when it has none. */
export function huaqiuUploadSuffix(filename: string): string | undefined {
  const base = filename.split(/[\\/]/).pop() ?? ''
  return /\.([^.]+)$/.exec(base)?.[1]?.toLowerCase()
}

/** Whether the filename's suffix is one the endpoint is known to accept. */
export function isAcceptedHuaqiuUploadFilename(filename: string): boolean {
  const suffix = huaqiuUploadSuffix(filename)
  return suffix !== undefined && HUAQIU_UPLOAD_ACCEPTED_SUFFIXES.includes(suffix)
}

/** One file to place inside the uploaded ZIP. */
export interface ArchiveEntry {
  /** POSIX-style relative path inside the ZIP; no absolute paths or `..`. */
  readonly name: string
  /** Text is UTF-8 encoded; binary data is used verbatim. */
  readonly data: string | Uint8Array | ArrayBuffer
}

/** The endpoint's response envelope (both success and business failure). */
export interface HuaqiuUploadResponse {
  readonly code: number
  readonly message?: string
  readonly result?: {
    readonly url?: string
    readonly fileName?: string
    readonly fileSize?: number
    readonly fileSuffix?: string | null
    readonly finalName?: string
    readonly id?: string
    readonly type?: number
  } | null
}

/** A successful upload: the hosted archive URL plus the untouched envelope. */
export interface HuaqiuUploadResult {
  readonly url: string
  readonly code: number
  readonly message?: string
  readonly raw: HuaqiuUploadResponse
}

/**
 * Transport-level options. Everything is optional: the defaults reproduce the
 * request made by HQ EDA's `sch_sub_gen/upload_zip` route.
 */
export interface HuaqiuUploadOptions {
  /** Override the endpoint (tests, proxies, a future regional endpoint). */
  readonly endpoint?: string
  /** Multipart field name; the endpoint expects `file`. */
  readonly fieldName?: string
  /** Filename sent in the `Content-Disposition` of the part; conventionally `*.zip`. */
  readonly filename?: string
  /** MIME type of the part; defaults to `application/zip`. */
  readonly contentType?: string
  /** Extra headers (for example a future auth header); never sent by default. */
  readonly headers?: HeadersInit
  /** Cancellation / timeout for the fetch. */
  readonly signal?: AbortSignal
  /** Injectable fetch implementation; defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch
}

/** An upload failed at transport, envelope, or business-code level. */
export class HuaqiuUploadError extends Error {
  override readonly name = 'HuaqiuUploadError'
  /** Business code from the envelope, when one was received. */
  readonly code?: number
  /** HTTP status, when a response was received. */
  readonly status?: number
  /** Parsed envelope or raw error text, for diagnostics. */
  readonly raw?: unknown

  constructor(
    message: string,
    details: { code?: number; status?: number; raw?: unknown } = {},
  ) {
    super(message)
    if (details.code !== undefined) this.code = details.code
    if (details.status !== undefined) this.status = details.status
    if (details.raw !== undefined) this.raw = details.raw
  }
}

const encoder = new TextEncoder()

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let value = i
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[i] = value >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function entryBytes(data: ArchiveEntry['data']): Uint8Array {
  if (typeof data === 'string') return encoder.encode(data)
  if (data instanceof Uint8Array) return data
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  throw new HuaqiuUploadError('archive entry data must be a string, Uint8Array or ArrayBuffer')
}

/** Normalise and validate an entry path; ZIP-slip inputs are rejected. */
export function normalizeEntryName(name: string): string {
  if (typeof name !== 'string' || name.trim() === '') {
    throw new HuaqiuUploadError('archive entry name must be a non-empty string')
  }
  let normalised = name.replace(/\\/g, '/')
  while (normalised.startsWith('./')) normalised = normalised.slice(2)
  if (normalised.startsWith('/') || /^[a-z]:/i.test(normalised)) {
    throw new HuaqiuUploadError(`archive entry must be relative: ${name}`)
  }
  const segments = normalised.split('/')
  if (segments.some(segment => segment === '' || segment === '.' || segment === '..')) {
    throw new HuaqiuUploadError(`archive entry has an unsafe path: ${name}`)
  }
  return segments.join('/')
}

/**
 * Build a STORE-method ZIP from in-memory entries.
 *
 * Fixed 1980-01-01 timestamps keep output byte-for-byte deterministic, which
 * makes archives reproducible and easy to assert in tests. Filenames are
 * UTF-8; the UTF-8 flag is set only when needed.
 *
 * @param entries - files to include.
 * @returns the complete ZIP bytes.
 * @throws HuaqiuUploadError on an unsafe or malformed entry.
 */
export function createZip(entries: readonly ArchiveEntry[]): Uint8Array {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new HuaqiuUploadError('cannot build an empty archive')
  }

  const prepared = entries.map(entry => {
    const name = normalizeEntryName(entry.name)
    const nameBytes = encoder.encode(name)
    const data = entryBytes(entry.data)
    return {
      nameBytes,
      data,
      crc: crc32(data),
      utf8: nameBytes.some(byte => byte > 0x7f) ? 0x0800 : 0,
    }
  })

  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let offset = 0
  const offsets: number[] = []

  for (const item of prepared) {
    const local = new Uint8Array(30 + item.nameBytes.length)
    const view = new DataView(local.buffer)
    view.setUint32(0, 0x04034b50, true)
    view.setUint16(4, 20, true)
    view.setUint16(6, item.utf8, true)
    view.setUint16(8, 0, true) // STORE
    view.setUint16(10, 0, true) // 00:00:00
    view.setUint16(12, 0x0021, true) // 1980-01-01
    view.setUint32(14, item.crc, true)
    view.setUint32(18, item.data.length, true)
    view.setUint32(22, item.data.length, true)
    view.setUint16(26, item.nameBytes.length, true)
    view.setUint16(28, 0, true)
    local.set(item.nameBytes, 30)
    localParts.push(local, item.data)
    offsets.push(offset)
    offset += local.length + item.data.length
  }

  const centralStart = offset
  let centralSize = 0
  prepared.forEach((item, index) => {
    const central = new Uint8Array(46 + item.nameBytes.length)
    const view = new DataView(central.buffer)
    view.setUint32(0, 0x02014b50, true)
    view.setUint16(4, 20, true)
    view.setUint16(6, 20, true)
    view.setUint16(8, item.utf8, true)
    view.setUint16(10, 0, true)
    view.setUint16(12, 0, true)
    view.setUint16(14, 0x0021, true)
    view.setUint32(16, item.crc, true)
    view.setUint32(20, item.data.length, true)
    view.setUint32(24, item.data.length, true)
    view.setUint16(28, item.nameBytes.length, true)
    view.setUint32(42, offsets[index]!, true)
    central.set(item.nameBytes, 46)
    centralParts.push(central)
    centralSize += central.length
  })

  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  endView.setUint32(0, 0x06054b50, true)
  endView.setUint16(8, prepared.length, true)
  endView.setUint16(10, prepared.length, true)
  endView.setUint32(12, centralSize, true)
  endView.setUint32(16, centralStart, true)

  const parts = [...localParts, ...centralParts, end]
  const zip = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let cursor = 0
  for (const part of parts) {
    zip.set(part, cursor)
    cursor += part.length
  }
  return zip
}

/**
 * Upload an already-built ZIP (any bytes: `createZip`, fflate, JSZip, …).
 *
 * @param archive - ZIP bytes or a Blob carrying them.
 * @param options - endpoint, multipart field, filename and fetch overrides.
 * @returns the hosted URL and the response envelope.
 * @throws HuaqiuUploadError on HTTP failure, bad JSON, or a non-success code.
 */
export async function uploadArchive(
  archive: Blob | Uint8Array | ArrayBuffer,
  options: HuaqiuUploadOptions = {},
): Promise<HuaqiuUploadResult> {
  const contentType = options.contentType ?? 'application/zip'
  let blob: Blob
  if (archive instanceof Blob && archive.type !== '') {
    blob = archive
  } else if (archive instanceof Blob) {
    blob = new Blob([await archive.arrayBuffer()], { type: contentType })
  } else {
    blob = new Blob([entryBytes(archive) as BlobPart], { type: contentType })
  }

  const form = new FormData()
  form.append(options.fieldName ?? 'file', blob, options.filename ?? 'upload.zip')

  const doFetch = options.fetchImpl ?? globalThis.fetch
  const response = await doFetch(options.endpoint ?? HUAQIU_DATASTREAM_UPLOAD_URL, {
    method: 'POST',
    body: form,
    ...(options.headers === undefined ? {} : { headers: options.headers }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  })

  // A malformed multipart request gets a plain Spring 400 document, while a
  // well-formed request with a business error gets HTTP 200 + code 500000.
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new HuaqiuUploadError(`upload endpoint HTTP ${response.status}`, {
      status: response.status,
      raw: body,
    })
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new HuaqiuUploadError('upload endpoint did not return JSON', { status: response.status })
  }

  if (typeof payload !== 'object' || payload === null || typeof (payload as { code?: unknown }).code !== 'number') {
    throw new HuaqiuUploadError('unexpected upload response envelope', {
      status: response.status,
      raw: payload,
    })
  }
  const envelope = payload as HuaqiuUploadResponse
  if (envelope.code !== HUAQIU_UPLOAD_SUCCESS_CODE || typeof envelope.result?.url !== 'string' || envelope.result.url === '') {
    throw new HuaqiuUploadError(
      `upload rejected: code ${envelope.code}${envelope.message ? ` (${envelope.message})` : ''}`,
      { code: envelope.code, status: response.status, raw: envelope },
    )
  }

  return {
    url: envelope.result.url,
    code: envelope.code,
    ...(envelope.message === undefined ? {} : { message: envelope.message }),
    raw: envelope,
  }
}

/**
 * Build and upload a ZIP from entries in one call.
 *
 * @param entries - files to package.
 * @param options - upload options; `filename` defaults to `upload.zip`.
 * @returns the hosted URL and the response envelope.
 */
export async function uploadZip(
  entries: readonly ArchiveEntry[],
  options: HuaqiuUploadOptions = {},
): Promise<HuaqiuUploadResult> {
  return uploadArchive(createZip(entries), options)
}

/** A file considered for a distributable DSH plugin archive. */
export interface PluginArchiveEntry {
  /** Relative POSIX path of the file; also used as the ZIP entry name. */
  readonly path: string
  /** Text is UTF-8 encoded; binary data is used verbatim. */
  readonly data: string | Uint8Array | ArrayBuffer
}

/** Optional policy overrides for {@link selectDistributablePluginFiles}. */
export interface PluginSelectionOptions {
  /** Force-include a path the default policy omits (never safety/denied paths). */
  readonly include?: (path: string) => boolean
  /** Force-exclude a path the default policy allows. */
  readonly exclude?: (path: string) => boolean
}

/**
 * Roots that are never distributable content: dependency trees and local state.
 *
 * Deliberately short. Everything else in a package directory ships — `src/`,
 * `test/`, `docs/`, `examples/`, media, lockfiles, build configuration — because
 * the publisher decides what their artifact contains, not the packager.
 */
const DENIED_ROOT = /^(?:node_modules|\.git|\.plugin-manager)(?:\/|$)/i
/**
 * Files that must never leave the machine: the credentials a package directory
 * accumulates. The marketplace refuses these too, so dropping them here turns a
 * rejected submission into a preview the publisher can read.
 */
const DENIED_FILE = /(?:^|\/)(?:\.env(?:\.[^/]*)?|\.npmrc|\.yarnrc|\.netrc)$/i

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Every path a package manifest names as a file it needs at runtime.
 *
 * Covers `main`, `module`, `types`, `browser`, `bin`, every string in `exports`,
 * `dsh.bundle.patch` and `dsh.client`. Anything else in a manifest (a
 * description, a version) is not a path and is ignored on purpose.
 *
 * @param manifest - a parsed `package.json`, or anything else.
 * @returns relative POSIX paths, `./` prefixes removed.
 */
export function manifestEntryPoints(manifest: unknown): string[] {
  if (!isRecord(manifest)) return []
  const found = new Set<string>()
  const add = (value: unknown): void => {
    if (typeof value !== 'string') return
    let path = value.trim()
    while (path.startsWith('./')) path = path.slice(2)
    if (path !== '') found.add(path)
  }
  const walk = (value: unknown): void => {
    if (typeof value === 'string') add(value)
    else if (Array.isArray(value)) value.forEach(walk)
    else if (isRecord(value)) Object.values(value).forEach(walk)
  }

  for (const field of ['main', 'module', 'types', 'typings', 'browser', 'bin', 'exports']) {
    walk(manifest[field])
  }
  const dsh = isRecord(manifest.dsh) ? manifest.dsh : undefined
  if (dsh !== undefined) {
    const bundle = isRecord(dsh.bundle) ? dsh.bundle : undefined
    if (bundle !== undefined) walk(bundle.patch)
    walk(dsh.client)
  }
  return [...found]
}

/**
 * Apply the distributable-content policy: **ship the package as it is**.
 *
 * Three earlier versions of this function tried to guess what a plugin needs at
 * runtime — an allow-list of `lib/**`, locale JSON and images, then a deny-list
 * that still dropped `src/`, tests, lockfiles and build configuration, with
 * `src/` conditional on the manifest's entry points. Every one of them dropped
 * something a publisher meant to ship (`dsh-theme-holo` lost `index.js` and its
 * whole `tavern/` runtime; `dsh-tiny-aquarium` lost `src/` and `presets.json`),
 * and the marketplace then refused the artifact for not containing what its own
 * manifest declared. Guessing was the defect.
 *
 * So the rule is now the simple one the publisher expects: everything in the
 * package directory ships, except the three things that are never artifact
 * content — dependency trees (`node_modules/`), version-control metadata
 * (`.git/`) and DSH manager state (`.plugin-manager/`) — plus credential files
 * (`.env*`, `.npmrc`, `.yarnrc`, `.netrc`), which the marketplace refuses
 * anyway and which must never be uploaded to a public bucket.
 *
 * @param path - relative POSIX path of a candidate file.
 * @param options - policy overrides.
 * @returns whether the file belongs in the archive.
 */
export function isDistributablePluginFile(path: string, options: PluginSelectionOptions = {}): boolean {
  let normalised: string
  try {
    normalised = normalizeEntryName(path)
  } catch {
    return false
  }
  // Denials are not overridable: a caller's `include` predicate must not turn a
  // workspace symlink or a .env file into an artifact.
  if (DENIED_ROOT.test(normalised) || DENIED_FILE.test(normalised)) return false
  if (options.exclude?.(normalised) === true) return false
  if (options.include?.(normalised) === true) return true
  return true
}

/**
 * Filter candidate files with {@link isDistributablePluginFile} and package
 * them with their relative path as the ZIP entry name.
 *
 * @param files - candidates read from an installed plugin directory.
 * @param options - policy overrides.
 * @returns entries ready for {@link uploadZip}.
 */
export function selectDistributablePluginFiles(
  files: readonly PluginArchiveEntry[],
  options: PluginSelectionOptions = {},
): ArchiveEntry[] {
  return files
    .filter(file => isDistributablePluginFile(file.path, options))
    .map(file => ({ name: normalizeEntryName(file.path), data: file.data }))
}
