/**
 * Add plugin: installing an arbitrary package spec through DSH's plugin
 * manager.
 *
 * The official Plugins page runs this flow inside its own Add plugin dialog,
 * which is not reachable from a standalone panel and is disabled in profiles
 * that replace that page. This module maps the same Host manager calls
 * (`inspect`, `registries`, `installBundle`) onto the small wire shapes the
 * market's own dialog renders, keeping the market's UI free of DSH's internal
 * types. DSH still owns every decision: what a spec names, whether it is a
 * bundle, compatibility, and the profile change.
 *
 * @module @huaqiu/dsh-plugin-market/host/add-service
 */
import type { AddInspection, AddInstallResult, AddRegistries } from '../shared/contracts'

/** An http(s) registry URL, as DSH's `--registry` takes it. */
const REGISTRY_URL = /^https?:\/\/\S+$/

/** The longest package-manager output tail carried to the browser. */
const MAX_OUTPUT = 4000

/** Whether a value is an installable registry URL. */
export function isRegistryUrl(value: string): boolean {
  return REGISTRY_URL.test(value)
}

/** The `PluginSpecInspection` fields this plugin reads from DSH's manager. */
export interface RawInspection {
  readonly status?: unknown
  readonly kind?: unknown
  readonly name?: unknown
  readonly version?: unknown
  readonly description?: unknown
  readonly host?: unknown
  readonly problem?: unknown
  readonly reason?: unknown
}

/** The `PluginRegistries` fields this plugin reads. */
export interface RawRegistries {
  readonly registry?: unknown
  readonly fallbackRegistries?: unknown
  readonly resolved?: unknown
}

/** The `ChangeResult` fields this plugin reads. */
export interface RawChangeResult {
  readonly changed?: unknown
  readonly application?: unknown
  readonly bundle?: unknown
  readonly version?: unknown
  readonly enabled?: unknown
  readonly restartReason?: unknown
  readonly error?: unknown
  readonly pendingBuilds?: unknown
  readonly packageResult?: unknown
  readonly logPath?: unknown
}

/**
 * The Add plugin host capabilities, resolved lazily from DSH's live plugin
 * manager on every call.
 */
export interface AddPluginPort {
  inspect(spec: string, registry: string | undefined): Promise<AddInspection>
  install(
    spec: string,
    registry: string | undefined,
    options: { readonly enable: boolean; readonly approvedBuilds?: readonly string[] },
  ): Promise<AddInstallResult>
  registries(): Promise<AddRegistries>
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** A registry URL in pnpm's comparison form (lower-case host, trailing slash). */
function normalizeUrl(value: unknown): string | null {
  const raw = textOf(value)
  if (raw === undefined) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (!url.pathname.endsWith('/')) url.pathname += '/'
    return url.href
  } catch {
    return null
  }
}

/**
 * Narrow DSH's inspection answer to the wire shape.
 * @param raw - the Host manager's answer.
 * @returns the accepted package or the refusal with its reason.
 */
export function toAddInspection(raw: RawInspection): AddInspection {
  if (raw.status === 'accepted') {
    const kind = textOf(raw.kind) ?? 'registry'
    const name = textOf(raw.name)
    const version = textOf(raw.version)
    const description = textOf(raw.description)
    const host = textOf(raw.host)
    return {
      status: 'accepted',
      kind,
      ...(name === undefined ? {} : { name }),
      ...(version === undefined ? {} : { version }),
      ...(description === undefined ? {} : { description }),
      ...(host === undefined ? {} : { host }),
    }
  }
  return {
    status: 'refused',
    problem: textOf(raw.problem) ?? 'unknown',
    reason: textOf(raw.reason) ?? 'the plugin manager refused this spec',
    reasonCode: textOf(raw.reason) === undefined ? 'problem.refused' : undefined,
  }
}

/**
 * What the dialog offers as install sources: the Host's configured first
 * registry (or pnpm's own when none is configured), its fallbacks, and pnpm's
 * own configuration, each once.
 * @param raw - the Host manager's registry report.
 * @returns the default plus the distinct alternatives.
 */
export function toAddRegistries(raw: RawRegistries): AddRegistries {
  const offered: string[] = []
  const push = (value: unknown): void => {
    const url = normalizeUrl(value)
    if (url !== null && !offered.includes(url)) offered.push(url)
  }
  const configured = normalizeUrl(raw.registry)
  push(raw.registry)
  if (Array.isArray(raw.fallbackRegistries)) {
    for (const item of raw.fallbackRegistries) push(item)
  }
  const own = normalizeUrl(raw.resolved)
  const defaultUrl = configured ?? own
  const urls = offered.filter((url) => url !== defaultUrl)
  if (own !== null && own !== defaultUrl && !urls.includes(own)) urls.push(own)
  return { defaultUrl, urls }
}

function incompatibleNames(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const names: string[] = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue
    const entry = item as { name?: unknown; version?: unknown }
    const name = textOf(entry.name)
    if (name === undefined) continue
    const version = textOf(entry.version)
    names.push(version === undefined ? name : `${name}@${version}`)
  }
  return names.length === 0 ? undefined : names
}

function errorOf(value: unknown): AddInstallResult['error'] | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  const code = textOf(record.code)
  if (code === undefined) return undefined
  const diagnostic = textOf(record.diagnostic)
  const incompatible = incompatibleNames(record.incompatible)
  return {
    code,
    ...(diagnostic === undefined ? {} : { diagnostic }),
    ...(incompatible === undefined ? {} : { incompatible }),
  }
}

function outputTail(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const output = textOf((value as { output?: unknown }).output)
  if (output === undefined) return undefined
  return output.length > MAX_OUTPUT ? output.slice(output.length - MAX_OUTPUT) : output
}

const APPLICATIONS = new Set<AddInstallResult['application']>([
  'applied',
  'restart-required',
  'overridden',
  'failed',
  'cancelled',
])

/**
 * Narrow DSH's `ChangeResult` to the wire shape.
 * @param raw - the Host manager's settled result.
 * @returns the outcome the dialog renders.
 */
export function toAddInstallResult(raw: RawChangeResult): AddInstallResult {
  const application = typeof raw.application === 'string' && APPLICATIONS.has(raw.application as AddInstallResult['application'])
    ? raw.application as AddInstallResult['application']
    : 'failed'
  const bundle = textOf(raw.bundle)
  const version = textOf(raw.version)
  const restartReason = textOf(raw.restartReason)
  const output = outputTail(raw.packageResult)
  const logPath = textOf(raw.logPath)
  const error = errorOf(raw.error)
  const pendingBuilds = Array.isArray(raw.pendingBuilds)
    ? raw.pendingBuilds.filter((item): item is string => typeof item === 'string' && item !== '')
    : []
  return {
    changed: raw.changed === true,
    application,
    ...(bundle === undefined ? {} : { bundle }),
    ...(version === undefined ? {} : { version }),
    ...(typeof raw.enabled === 'boolean' ? { enabled: raw.enabled } : {}),
    ...(restartReason === undefined ? {} : { restartReason }),
    ...(error === undefined ? {} : { error }),
    ...(pendingBuilds.length === 0 ? {} : { pendingBuilds }),
    ...(output === undefined ? {} : { output }),
    ...(logPath === undefined ? {} : { logPath }),
  }
}

/**
 * Turn a rejected `installBundle` into a failed result when the refusal
 * carries DSH's management code (for example `incompatible-version`), so the
 * dialog can name it instead of showing a transport error.
 * @param error - the rejection from the Host manager.
 * @returns a failed result, or null when the error has no management code.
 */
export function managementFailureResult(error: unknown): AddInstallResult | null {
  if (typeof error !== 'object' || error === null) return null
  const record = error as { code?: unknown; message?: unknown; incompatible?: unknown; diagnostic?: unknown }
  const code = textOf(record.code)
  if (code === undefined) return null
  const diagnostic = textOf(record.diagnostic) ?? textOf(record.message)
  const incompatible = incompatibleNames(record.incompatible)
  return {
    changed: false,
    application: 'failed',
    error: {
      code,
      ...(diagnostic === undefined ? {} : { diagnostic }),
      ...(incompatible === undefined ? {} : { incompatible }),
    },
  }
}
