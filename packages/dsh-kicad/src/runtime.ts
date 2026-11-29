/**
 * The KiCad Python runtime, as the desktop registers it.
 *
 * ── Ownership ────────────────────────────────────────────────────────────────
 * DSH Desktop owns the interpreter: it resolves the bundled Python inside
 * `resources/`, proves `kicad-python` imports, and publishes the result before
 * any plugin loads. This module only *reads* that decision.
 *
 * It deliberately cannot:
 *   - search PATH or a vendor directory for an interpreter,
 *   - run a version probe or `pip`,
 *   - install, upgrade or repair anything,
 *   - invent `KICAD_API_SOCKET` / `KICAD_API_TOKEN`.
 *
 * A standalone DSH (HQ Edge, CI, a developer shell) has no desktop capability;
 * `DSH_KICAD_PYTHON` still names the interpreter there, exactly as before.
 *
 * @module
 */

/** Interpreter path. Existing contract: the *only* variable older setups need. */
export const KICAD_PYTHON_ENV = 'DSH_KICAD_PYTHON'

/**
 * Isolated site-packages directory that holds `kicad-python` and its native
 * dependencies, alongside {@link KICAD_PYTHON_ENV}.
 *
 * The bundled interpreter keeps KiCad's libraries out of the Office payload, so
 * an interpreter alone is not always enough to import `kipy`.
 */
export const KICAD_PYTHON_SITE_ENV = 'DSH_KICAD_PYTHON_SITE_PACKAGES'

/**
 * The desktop's validated capability record, as JSON.
 *
 * Carries the versions it proved, so a tool call can explain a version mismatch
 * without paying for a probe of its own.
 */
export const KICAD_PYTHON_RUNTIME_ENV = 'DSH_KICAD_PYTHON_RUNTIME'

/** Where the interpreter came from. */
export type KiCadPythonRuntimeSource = 'desktop' | 'environment' | 'none'

/** Read-only view of the interpreter the plugin will use. */
export interface KiCadPythonRuntime {
  /** Whether an interpreter is known at all — not whether KiCad is reachable. */
  readonly available: boolean
  /** `desktop` = validated capability record, `environment` = bare env var. */
  readonly source: KiCadPythonRuntimeSource
  /** Absolute interpreter path. */
  readonly executablePath?: string
  /** Isolated site-packages directory, when the runtime is split across two. */
  readonly sitePackages?: string
  /** Interpreter version the desktop probed. */
  readonly pythonVersion?: string
  /** Installed `kicad-python` version the desktop probed. */
  readonly kicadPythonVersion?: string
  /** KiCad API version the installed bindings were generated against. */
  readonly apiVersion?: string
  /** Capabilities the desktop proved. */
  readonly capabilities: { readonly ipcClient: boolean }
  /** Why the capability record was rejected, for logs. */
  readonly failure?: string
}

const UNAVAILABLE: KiCadPythonRuntime = {
  available: false,
  source: 'none',
  capabilities: { ipcClient: false },
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined
}

/**
 * Parse the desktop's capability record.
 *
 * Validation is strict on purpose: a half-written record must not become a
 * python path we then spawn. Anything unusable is reported as a `failure` so the
 * caller can log it and fall back to the plain environment variable.
 * @param text - Raw `DSH_KICAD_PYTHON_RUNTIME` value.
 * @returns The record, or `undefined` when the JSON is not a capability record.
 */
export function parseKiCadPythonRuntimeRecord(text: string): KiCadPythonRuntime | undefined {
  let value: unknown
  try {
    value = JSON.parse(text) as unknown
  } catch {
    return undefined
  }
  if (!isRecord(value)) return undefined
  const executablePath = nonEmpty(value['executablePath'])
  const capabilities = isRecord(value['capabilities']) ? value['capabilities'] : {}
  const ipcClient = capabilities['ipcClient'] === true
  const available = value['available'] === true && executablePath !== undefined
  return {
    available,
    source: 'desktop',
    ...(executablePath === undefined ? {} : { executablePath }),
    ...(nonEmpty(value['sitePackages']) === undefined ? {} : { sitePackages: nonEmpty(value['sitePackages'])! }),
    ...(nonEmpty(value['version']) === undefined ? {} : { pythonVersion: nonEmpty(value['version'])! }),
    ...(nonEmpty(value['kicadPythonVersion']) === undefined
      ? {}
      : { kicadPythonVersion: nonEmpty(value['kicadPythonVersion'])! }),
    ...(nonEmpty(value['apiVersion']) === undefined ? {} : { apiVersion: nonEmpty(value['apiVersion'])! }),
    capabilities: { ipcClient: available && ipcClient },
    ...(available ? {} : { failure: nonEmpty(value['failure']) ?? 'the desktop reported no usable KiCad Python' }),
  }
}

/**
 * Read the runtime the desktop published, falling back to the plain variable.
 * @param env - Environment to read; defaults to the process environment.
 * @returns The best available record. Never throws, never probes.
 */
export function readKiCadPythonRuntime(env: NodeJS.ProcessEnv = process.env): KiCadPythonRuntime {
  const record = nonEmpty(env[KICAD_PYTHON_RUNTIME_ENV])
  if (record !== undefined) {
    const parsed = parseKiCadPythonRuntimeRecord(record)
    if (parsed?.available === true) return parsed
  }

  const sitePackages = nonEmpty(env[KICAD_PYTHON_SITE_ENV])
  const executablePath = nonEmpty(env[KICAD_PYTHON_ENV])
  if (executablePath === undefined) return UNAVAILABLE
  return {
    available: true,
    source: 'environment',
    executablePath,
    ...(sitePackages === undefined ? {} : { sitePackages }),
    // A bare interpreter path proves nothing but its own location.
    capabilities: { ipcClient: false },
  }
}

/**
 * Build the environment for a KiCad IPC child process.
 *
 * The isolated site-packages is the only thing added, and only when the runtime
 * declared one; unrelated inherited values pass through untouched. The KiCad
 * IPC socket and token are never set here — they belong to the KiCad session the
 * scripts discover themselves.
 * @param sitePackages - Isolated directory from the runtime record.
 * @param base - Inherited environment; never mutated.
 * @returns A complete environment, or `undefined` to inherit unchanged.
 */
export function kicadPythonChildEnvironment(
  sitePackages: string | undefined,
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv | undefined {
  if (sitePackages === undefined) return undefined
  const inherited = base['PYTHONPATH']
  const separator = process.platform === 'win32' ? ';' : ':'
  return {
    ...base,
    PYTHONPATH:
      inherited === undefined || inherited === ''
        ? sitePackages
        : `${sitePackages}${separator}${inherited}`,
    PYTHONNOUSERSITE: '1',
  }
}
