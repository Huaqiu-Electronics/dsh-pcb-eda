/**
 * Configuration for `@huaqiu/dsh-kicad`.
 *
 * Deliberately small. Everything KiCad-specific (socket, token, board state)
 * belongs to KiCad and the bundled scripts — the scripts read
 * `KICAD_API_SOCKET` / `KICAD_API_TOKEN` that KiCad injects, and this package
 * never guesses them. The only host configuration here is *how to reach the
 * Python environment that owns `kipy`*, which is a machine concern, not a
 * design concern.
 *
 * @module
 */

import { KICAD_PYTHON_ENV, readKiCadPythonRuntime } from './runtime.js'

/** Configuration accepted by the plugin's `apply()`. */
export interface KicadConfig {
  /**
   * Python interpreter used to run the bundled KiCad scripts. It must be able to
   * import the official `kicad-python` package (`kipy`).
   */
  pythonPath: string
  /**
   * Where {@link pythonPath} came from. `desktop` means DSH Desktop resolved and
   * validated it; `environment` means a bare `DSH_KICAD_PYTHON`; `config` means
   * the plugin config file pinned it; `default` means nothing was supplied.
   */
  pythonSource: 'config' | 'desktop' | 'environment' | 'default'
  /**
   * Isolated site-packages directory that carries `kipy` when the interpreter's
   * own site-packages does not (the bundled desktop runtime keeps KiCad's
   * libraries apart from the Office ones). Absent means "the interpreter alone
   * is enough".
   */
  sitePackages?: string
  /**
   * Skills root override — the directory that CONTAINS the bundled skill
   * directories (`<root>/kicad-ipc`, `<root>/hardware-design-brief`). Defaults
   * to the package's own `skills/`. Relocates the whole skill set at once; the
   * per-skill layout below it never changes.
   */
  skillsDir?: string
  /** Per-script timeout in milliseconds. */
  timeoutMs: number
  /** Timeout for the two diagnostic scripts, which are fast but must be prompt. */
  diagnosticTimeoutMs: number
  /** Timeout for `refill_zones`, which can legitimately block for ~2 minutes. */
  refillTimeoutMs: number
}

export type KicadConfigInput = Partial<KicadConfig>

/** Default Python interpreter when nothing is configured. */
export const DEFAULT_PYTHON_PATH = 'python3'

const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_DIAGNOSTIC_TIMEOUT_MS = 15_000
/** `refill_zones.py` polls zone fills; the script itself documents ~120 s. */
const DEFAULT_REFILL_TIMEOUT_MS = 150_000

function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) return value
  }
  return undefined
}

/**
 * Resolve the effective configuration.
 *
 * Precedence matches the rest of the Huaqiu DSH package set: explicit plugin
 * config wins over the environment, which wins over the default. The desktop's
 * validated capability is read *through* `DSH_KICAD_PYTHON` (it injects that
 * variable), so this order never strands a bundled runtime; the capability
 * record adds the isolated site-packages and the versions it proved.
 */
export function resolveKicadConfig(input: KicadConfigInput = {}): KicadConfig {
  const runtime = readKiCadPythonRuntime(process.env)
  const runtimeInterpreter = runtime.available ? firstNonEmpty(runtime.executablePath) : undefined
  const configured = firstNonEmpty(input.pythonPath)
  const fromEnvironment = firstNonEmpty(process.env[KICAD_PYTHON_ENV])

  const pythonPath = configured ?? fromEnvironment ?? runtimeInterpreter ?? DEFAULT_PYTHON_PATH
  const pythonSource: KicadConfig['pythonSource'] = configured
    ? 'config'
    : runtime.source === 'desktop' && pythonPath === runtimeInterpreter
      ? 'desktop'
      : pythonPath === fromEnvironment && fromEnvironment !== undefined
        ? 'environment'
        : 'default'

  // The record's site-packages describes exactly one interpreter. Attaching it to
  // a different one would resolve `kipy` against mismatched native binaries, so
  // it only travels with the interpreter it was validated against.
  const sitePackages =
    firstNonEmpty(input.sitePackages) ??
    (pythonPath === runtimeInterpreter ? firstNonEmpty(runtime.sitePackages) : undefined)

  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const diagnosticTimeoutMs = input.diagnosticTimeoutMs ?? DEFAULT_DIAGNOSTIC_TIMEOUT_MS
  const refillTimeoutMs = input.refillTimeoutMs ?? DEFAULT_REFILL_TIMEOUT_MS

  return {
    pythonPath,
    pythonSource,
    ...(sitePackages === undefined ? {} : { sitePackages }),
    ...(input.skillsDir ? { skillsDir: input.skillsDir } : {}),
    timeoutMs,
    diagnosticTimeoutMs,
    refillTimeoutMs,
  }
}

/** Whether any host configuration was supplied (used for startup logging). */
export function hasHostConfig(input: KicadConfigInput = {}): boolean {
  return Boolean(
    input.pythonPath ??
      process.env['DSH_KICAD_PYTHON'] ??
      input.skillsDir ??
      process.env['DSH_KICAD_SKILLS_DIR'],
  )
}
