/**
 * Companion files: the MTL and textures an OBJ names, the buffers and images a
 * glTF names.
 *
 * The rule the task sets (§5.4, §5.5) is that a document's dependencies are read
 * through DSH's authorized file access and served from memory — never through a
 * second HTTP file server, never by letting Three.js fetch a `file://` path, and
 * never by following an absolute or remote URL a document happens to contain.
 * So the flow is: read bytes through the Host, hand them to the loader as
 * `blob:` URLs, and revoke every URL when the document closes.
 *
 * Three.js loaders resolve a declared reference against a base path and then ask
 * their `LoadingManager` for the final URL, which is the one seam this module
 * uses: `setURLModifier` maps that URL to the blob this module already holds. A
 * reference this module could not read is left alone, so the loader reports the
 * fetch failure itself and the model keeps whatever geometry it could parse.
 *
 * @module @huaqiu/dsh-hardware-ui/client/document/model/companions
 */

import { LoadingManager } from 'three'
import type { CompanionReader } from './types.js'

/** Readable text of a `Uint8Array`, without a BOM. */
export function decodeText(bytes: Uint8Array): string {
  const text = new TextDecoder('utf-8').decode(bytes)
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

/**
 * Resolve one declared reference against the document that declared it.
 *
 * Mirrors the document-preview convention already used for child sheets: `/` and
 * `\` are interchangeable, `.`/`..` collapse, and a reference that climbs above
 * its directory stays as written — the Host, not this module, decides what is
 * inside the authorized workspace.
 * @param basePath - absolute path of the declaring document.
 * @param reference - the reference exactly as the file wrote it.
 * @returns the resolved path, or undefined for an empty or unusable reference.
 */
export function resolveCompanionPath(basePath: string, reference: string): string | undefined {
  const trimmed = reference.trim().replaceAll('\\', '/')
  if (trimmed === '') return undefined
  // A URI scheme, an absolute URL or a data URI is never a file beside this
  // document: §5.5 forbids following a URL a document references on its own.
  if (/^[a-z][a-z\d+.-]*:/iu.test(trimmed) && !/^[a-z]:\//iu.test(trimmed)) return undefined
  if (trimmed.startsWith('//')) return undefined
  const absolute = trimmed.startsWith('/') || /^[a-z]:\//iu.test(trimmed)
  const normalizedBase = basePath.replaceAll('\\', '/')
  const slash = normalizedBase.lastIndexOf('/')
  const base = absolute ? '' : normalizedBase.slice(0, slash + 1)
  const joined = absolute ? trimmed : `${base}${trimmed}`
  // Whether the *result* is rooted is decided by whichever path supplied the
  // root — a relative reference onto an absolute base must stay absolute, or the
  // Host would resolve it against the wrong place.
  const rooted = absolute ? trimmed.startsWith('/') : normalizedBase.startsWith('/')
  const segments: string[] = []
  for (const segment of joined.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (segments.length === 0 || segments[segments.length - 1] === '..') segments.push('..')
      else segments.pop()
      continue
    }
    segments.push(segment)
  }
  if (segments.length === 0) return undefined
  return rooted ? `/${segments.join('/')}` : segments.join('/')
}

/** Directory part of a path, `\`- or `/`-separated. */
export function directoryOf(path: string): string {
  const normalized = path.replaceAll('\\', '/')
  const slash = normalized.lastIndexOf('/')
  return slash === -1 ? '' : normalized.slice(0, slash)
}

/** Final segment of a path. */
export function nameOf(path: string): string {
  const normalized = path.replaceAll('\\', '/')
  return normalized.slice(normalized.lastIndexOf('/') + 1)
}

/** URL spelling of a filesystem path, which is what a loader will ask about. */
function urlKey(value: string): string {
  let text = value.replaceAll('\\', '/')
  const suffix = text.search(/[?#]/u)
  if (suffix !== -1) text = text.slice(0, suffix)
  if (text.startsWith('file://')) text = text.slice('file://'.length)
  try {
    text = decodeURIComponent(text)
  } catch {
    // A malformed escape is still the string the loader asked about.
  }
  return text.toLowerCase()
}

/** Media type for a texture, so the browser decodes it without sniffing. */
function mediaTypeOf(name: string): string {
  const lower = name.toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.ktx2')) return 'image/ktx2'
  if (lower.endsWith('.bin')) return 'application/octet-stream'
  return 'application/octet-stream'
}

/** One companion file that was read successfully. */
export interface CompanionFile {
  readonly bytes: Uint8Array
  /** Absolute path it was read from; the base for that file's own references. */
  readonly path: string
}

/** The resolving surface one adapter uses for a single document. */
export interface Companions {
  /** A `LoadingManager` whose URL modifier answers from the files already read. */
  readonly manager: LoadingManager
  /**
   * Read one declared reference through the Host.
   * @param reference - reference as written in the declaring file.
   * @param basePath - path of the declaring file; the document itself by default.
   * @returns the bytes and their path, or undefined when they could not be read.
   */
  readBytes(reference: string, basePath?: string): Promise<CompanionFile | undefined>
  /**
   * Publish one read file to the loader as an object URL.
   * @param file - bytes and the path they came from.
   * @returns the blob URL now mapped for that path.
   */
  publish(file: CompanionFile): string
  /** Problems worth telling the user about; never fatal (§5.4). */
  readonly warnings: readonly string[]
  /** Revoke every object URL this bundle created. Idempotent. */
  dispose(): void
}

export interface CompanionsOptions {
  /** Absolute path of the document that declares the references. */
  readonly path?: string
  readonly read?: CompanionReader
  readonly signal: AbortSignal
}

/**
 * Create the companion bundle for one document.
 * @param options - the document's path, the Host reader, and the document lifetime.
 * @returns the resolving surface; `dispose()` before the model is released.
 */
export function createCompanions(options: CompanionsOptions): Companions {
  const manager = new LoadingManager()
  const byKey = new Map<string, string>()
  const urls: string[] = []
  const warnings: string[] = []
  const warned = new Set<string>()
  const pending = new Map<string, Promise<CompanionFile | undefined>>()
  // One empty blob stands in for every reference this module will not fetch.
  let blocked: string | undefined
  let disposed = false

  /** Record one unreadable reference once, however many requests mention it. */
  const warn = (reference: string): void => {
    if (warned.has(reference)) return
    warned.add(reference)
    warnings.push(reference)
  }

  const register = (absolutePath: string, url: string): void => {
    byKey.set(urlKey(absolutePath), url)
    // A loader may hand back only the file name after mangling a Windows base
    // path; the name is the last resort, not the first answer.
    const name = urlKey(nameOf(absolutePath))
    if (!byKey.has(name)) byKey.set(name, url)
  }

  /**
   * The one seam between a loader and the network.
   *
   * Three things happen here, and the second is the security-relevant one: a
   * reference this module already read resolves to its in-memory blob, an
   * embedded `data:` URI is left alone (no request is made for it), and anything
   * else — an unreadable file, an `https://` URL a document declared — becomes an
   * empty blob. That is §5.5's "do not fetch arbitrary external URLs" enforced at
   * the only place a fetch can start, and it also keeps a missing texture from
   * costing a network round trip before the model appears.
   */
  manager.setURLModifier((url) => {
    const key = urlKey(url)
    const direct = byKey.get(key)
    if (direct !== undefined) return direct
    const byName = byKey.get(urlKey(nameOf(key)))
    if (byName !== undefined) return byName
    if (/^data:/iu.test(url)) return url
    // A remote reference is the one case the adapter never saw: its own reads
    // only ever produced local paths, so this is where it becomes a warning.
    if (/^[a-z][a-z\d+.-]*:\/\//iu.test(url)) warn(url)
    if (blocked === undefined) {
      blocked = URL.createObjectURL(new Blob([], { type: 'application/octet-stream' }))
      urls.push(blocked)
    }
    return blocked
  })

  const readBytes = async (reference: string, basePath?: string): Promise<CompanionFile | undefined> => {
    if (disposed) return undefined
    const base = basePath ?? options.path
    const key = `${base ?? ''}\u0000${reference}`
    const cached = pending.get(key)
    if (cached !== undefined) return cached
    const task = (async (): Promise<CompanionFile | undefined> => {
      if (base === undefined) {
        // Without the Host's absolute path there is no base to resolve against,
        // and guessing one would read the wrong file.
        warn(reference)
        return undefined
      }
      if (options.read === undefined) {
        warn(reference)
        return undefined
      }
      const resolved = resolveCompanionPath(base, reference)
      if (resolved === undefined) {
        warn(reference)
        return undefined
      }
      const bytes = await options.read(resolved, options.signal).catch(() => undefined)
      if (bytes === undefined || bytes.byteLength === 0) {
        warn(reference)
        return undefined
      }
      return { bytes, path: resolved }
    })()
    pending.set(key, task)
    return task
  }

  const publish = (file: CompanionFile): string => {
    const existing = byKey.get(urlKey(file.path))
    if (existing !== undefined) return existing
    const url = URL.createObjectURL(new Blob(
      [file.bytes as unknown as BlobPart],
      { type: mediaTypeOf(file.path) },
    ))
    urls.push(url)
    register(file.path, url)
    return url
  }

  return {
    manager,
    readBytes,
    publish,
    warnings,
    dispose: () => {
      if (disposed) return
      disposed = true
      for (const url of urls) URL.revokeObjectURL(url)
      urls.length = 0
      byKey.clear()
      pending.clear()
    },
  }
}

/**
 * Wait until every request the manager was given has finished.
 *
 * Only the OBJ path needs this. `MTLLoader` hands back its materials
 * synchronously, but each texture's image is still arriving when it does, and
 * the viewer draws exactly one frame after a mount — a texture that lands after
 * that frame stays invisible until the user moves the camera. Awaiting the
 * manager means the first frame already has colour.
 *
 * The wait is bounded on purpose: a texture that never arrives must not hold a
 * document open, because the geometry is worth showing without it (§5.8).
 * @param manager - the loading manager that owns the queued requests.
 * @param timeoutMs - longest time to wait before drawing without the stragglers.
 * @returns a promise that resolves when the queue drains or the bound expires.
 */
export function whenIdle(manager: LoadingManager, timeoutMs = 4_000): Promise<void> {
  return new Promise((resolvePromise) => {
    let settled = false
    const previous = manager.onLoad
    const settle = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      manager.onLoad = previous
      resolvePromise()
    }
    const timer = setTimeout(settle, timeoutMs)
    manager.onLoad = () => {
      previous()
      settle()
    }
  })
}

/** Declared references in an MTL file: every `map_*` and the two bump spellings. */
export function mtlTextureReferences(text: string): string[] {  const found: string[] = []
  for (const line of text.split(/\r?\n/u)) {
    const match = /^\s*(map_[a-z_]+|bump|disp|decal|refl|norm)\s+(?:-\S+\s+)*(.+?)\s*$/iu.exec(line)
    if (match?.[2] !== undefined && match[2] !== '') found.push(match[2])
  }
  return found
}

/** Library references an OBJ declares (`mtllib` may list several names per line). */
export function objLibraryReferences(text: string): string[] {
  const found: string[] = []
  for (const line of text.split(/\r?\n/u)) {
    const match = /^\s*mtllib\s+(.+?)\s*$/iu.exec(line)
    if (match?.[1] === undefined) continue
    for (const name of match[1].split(/\s+/u)) if (name !== '') found.push(name)
  }
  return found
}

/** One resource a glTF document declares outside itself. */
export interface GltfResource {
  /** The `uri` exactly as the document wrote it. */
  readonly reference: string
  /**
   * True for a buffer, false for an image.
   *
   * glTF draws the line itself: a `buffer` holds the accessor data the geometry
   * is made of, while an `image` is a material's texture. A missing buffer
   * leaves nothing to show and must be reported as a failed document; a missing
   * image costs colour and is a warning (§5.4, §5.5).
   */
  readonly geometry: boolean
}

/**
 * Resources a glTF JSON document declares outside itself.
 * @param json - the parsed document.
 * @returns buffers and images with relative or absolute `uri`s, buffers first.
 */
export function gltfResourceReferences(json: unknown): GltfResource[] {
  const found: GltfResource[] = []
  if (json === null || typeof json !== 'object') return found
  const record = json as { buffers?: unknown; images?: unknown }
  for (const [list, geometry] of [[record.buffers, true], [record.images, false]] as const) {
    if (!Array.isArray(list)) continue
    for (const entry of list) {
      if (entry === null || typeof entry !== 'object') continue
      const uri = (entry as { uri?: unknown }).uri
      // A `data:` URI is embedded, and an absolute or remote one is not this
      // document's to fetch; both are left to the loader.
      if (typeof uri === 'string' && uri !== '' && !uri.startsWith('data:')) found.push({ reference: uri, geometry })
    }
  }
  return found
}
