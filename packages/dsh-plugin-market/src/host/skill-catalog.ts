/**
 * The skill inventory DSH actually sees.
 *
 * DSH owns skill discovery (`ctx.skills`): project roots, custom roots, the
 * user DSH root (`$DSH_HOME/skills`), the shared agents root
 * (`$DSH_AGENTS_HOME/skills`) and the bundled root. This module asks that
 * registry first, so the Installed tab, Share candidates and skill packaging
 * all agree with DSH about which skills exist, where they live and which
 * source currently wins a name.
 *
 * The registry is layered by scope: a profile mounts its filesystem provider
 * inside the default agent preset, not in the global layer, so an unscoped
 * `list()` only returns plugin-registered skills. When the Host publishes
 * `agentPresets`, we retain the default preset scope for the duration of the
 * read and pass its key to `ctx.skills.list({ cwd, scope })` — the same read
 * the web UI's skill catalog performs.
 *
 * When the registry service is not mounted (tests, a Host started without the
 * skill bundle) it falls back to scanning the same filesystem roots DSH's
 * filesystem provider scans, with the same rank order and `.system` exclusion.
 *
 * @module @huaqiu/dsh-plugin-market/host/skill-catalog
 */
/// <reference lib="esnext.disposable" />
import { readdir, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { BundleSourceKind, ShareEligibility, Version } from '../shared/contracts'
import { skillEligibility } from './eligibility'
import { isSkillName, readSkillDirectory, resolveAgentsHome, skillRoots } from './skill'

/** The part of a `ctx.skills.list()` summary this module reads. */
export interface SkillSummaryLike {
  readonly name: string
  readonly description?: string
  readonly source?: string
  readonly path?: string
  readonly provider?: string
  readonly resourceBase?: {
    readonly kind?: string
    readonly path?: string
  }
}

/** The part of `ctx.skills` this module calls. */
export interface SkillRegistryLike {
  list(options?: { readonly cwd?: string; readonly scope?: unknown }): Promise<readonly SkillSummaryLike[]>
}

/** A retained DSH preset scope (`agentPresets.acquireScope()`); dispose it after the read. */
export interface SkillScopeLease extends AsyncDisposable {
  readonly key: unknown
}

export interface SkillEntry {
  readonly name: string
  readonly description: string | null
  /** `SkillSummary.source`: user-dsh, user-agents, project-dsh, … */
  readonly source: string
  /** Absolute skill directory containing `SKILL.md`, or null for virtual/flat skills. */
  readonly directory: string | null
  /** Version declared in SKILL.md frontmatter, when present. */
  readonly version: Version | null
  /** Whether SKILL.md exists with frontmatter the marketplace accepts. */
  readonly valid: boolean
}

export interface SkillCatalogOptions {
  readonly homeRoot: string
  /** Project root used for `.dsh/skills` and `.agents/skills` scanning. */
  readonly profileDir?: string
  /** Workspace directory DSH resolves project skill roots from. */
  readonly cwd?: string
  readonly agentsHome?: string
  readonly env?: NodeJS.ProcessEnv
  readonly resolveRegistry?: () => SkillRegistryLike | undefined
  /**
   * Retain the scope whose provider layers DSH shows the user (the default
   * agent preset). Absent when the Host publishes no `agentPresets` service.
   */
  readonly acquireScope?: () => Promise<SkillScopeLease | undefined>
}

export interface SkillCatalog {
  list(): Promise<readonly SkillEntry[]>
  /** The directory to package for a shareable skill, or null. */
  directoryOf(name: string): Promise<string | null>
}

export function isProjectSkillSource(source: string): boolean {
  return source === 'project-dsh' || source === 'project-agents'
}

/** Sources of non-official skills that users may share or uninstall. */
export function isShareableSkillSource(source: string): boolean {
  return !isSystemSkillSource(source) && source !== 'unknown'
}

/**
 * Sources supplied by the DSH installation or its plugins rather than by the
 * user: DSH-bundled roots, the host-configured custom roots (DSH's own agent
 * preset skills live in one) and skills a plugin registered at runtime.
 */
export function isSystemSkillSource(source: string): boolean {
  return source === 'bundled' || source === 'custom' || source === 'runtime'
}

/** The source label the Installed tab shows for a skill the marketplace does not manage. */
export function skillSourceKind(source: string): BundleSourceKind {
  if (source === 'user-dsh' || source === 'user-agents') return 'local'
  if (isProjectSkillSource(source)) return 'project'
  if (isSystemSkillSource(source)) return 'bundled'
  return 'unknown'
}

/** Share eligibility for a skill DSH reports; managed skills are market-owned. */
export function skillEligibilityOf(entry: SkillEntry, managed: boolean): ShareEligibility {
  if (managed) return skillEligibility({ managed: true, projectLevel: false, valid: true })
  return skillEligibility({
    managed: false,
    projectLevel: isProjectSkillSource(entry.source),
    valid: entry.valid,
    bundled: isSystemSkillSource(entry.source),
    shareable: entry.directory !== null && isShareableSkillSource(entry.source),
  })
}

function normalizedSource(value: unknown): string {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : 'unknown'
}

/** Directory bundle containing the summary's `SKILL.md`; flat `.md` skills return null. */
function directoryOfSummary(summary: SkillSummaryLike): string | null {
  if (typeof summary.path === 'string' && summary.path !== '' && basename(summary.path) === 'SKILL.md') {
    return dirname(summary.path)
  }
  const base = summary.resourceBase
  if (base?.kind === 'directory' && typeof base.path === 'string' && base.path !== '') return base.path
  return null
}

async function readEntry(
  directory: string,
  name: string,
  source: string,
  fallbackDescription: string | null = null,
): Promise<SkillEntry> {
  let description = fallbackDescription
  let version: Version | null = null
  let valid = false
  try {
    const facts = await readSkillDirectory(directory, name)
    description = facts.description
    version = facts.version
    valid = true
  } catch {
    valid = false
  }
  return { name, description, source, directory, version, valid }
}

async function hasSkillFile(directory: string): Promise<boolean> {
  try {
    return (await stat(join(directory, 'SKILL.md'))).isFile()
  } catch {
    return false
  }
}

export function createSkillCatalog(options: SkillCatalogOptions): SkillCatalog {
  const env = options.env ?? process.env
  const agentsHome = options.agentsHome ?? resolveAgentsHome(env)
  const projectRoot = options.cwd ?? options.profileDir

  async function fromSummaries(summaries: readonly SkillSummaryLike[]): Promise<SkillEntry[]> {
    const byName = new Map<string, SkillEntry>()
    for (const summary of summaries) {
      if (typeof summary.name !== 'string' || summary.name.trim() === '') continue
      const name = summary.name.trim()
      if (byName.has(name)) continue
      const source = normalizedSource(summary.source)
      const description = typeof summary.description === 'string' && summary.description.trim() !== ''
        ? summary.description.trim()
        : null
      const directory = directoryOfSummary(summary)
      if (directory === null) {
        byName.set(name, { name, description, source, directory: null, version: null, valid: false })
        continue
      }
      byName.set(name, await readEntry(directory, name, source, description))
    }
    return [...byName.values()]
  }

  async function scanRoots(): Promise<SkillEntry[]> {
    const seen = new Map<string, SkillEntry>()
    for (const root of skillRoots(options.homeRoot, projectRoot, agentsHome)) {
      let entries
      try {
        entries = await readdir(root.path, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries.sort((left, right) => (left.name < right.name ? -1 : 1))) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue
        if (root.skipSystem === true && entry.name === '.system') continue
        if (seen.has(entry.name)) continue
        const directory = join(root.path, entry.name)
        if (!(await hasSkillFile(directory))) continue
        seen.set(entry.name, await readEntry(directory, entry.name, root.source))
      }
    }
    return [...seen.values()]
  }

  async function list(): Promise<readonly SkillEntry[]> {
    const registry = options.resolveRegistry?.()
    if (registry !== undefined && typeof registry.list === 'function') {
      let lease: SkillScopeLease | undefined
      if (options.acquireScope !== undefined) {
        try {
          lease = await options.acquireScope()
        } catch {
          lease = undefined
        }
      }
      try {
        const base = options.cwd === undefined ? {} : { cwd: options.cwd }
        let summaries: readonly SkillSummaryLike[] | null = null
        if (lease !== undefined) {
          try {
            summaries = await registry.list({ ...base, scope: lease.key })
          } catch {
            summaries = null
          }
        }
        if (summaries === null) {
          try {
            summaries = await registry.list(base)
          } catch {
            summaries = null
          }
        }
        if (summaries !== null && summaries.length > 0) return await fromSummaries(summaries)
        // An empty answer is authoritative only when the registry really
        // answered; still fall back to the roots when it has no skills, since
        // a Host can mount a stub registry before its provider is ready.
      } finally {
        if (lease !== undefined) {
          try {
            await lease[Symbol.asyncDispose]()
          } catch {
            // Releasing a lease read must never fail the listing.
          }
        }
      }
    }
    return scanRoots()
  }

  return {
    list,
    async directoryOf(name) {
      if (!isSkillName(name)) return null
      const entry = (await list()).find((item) => item.name === name)
      if (entry === undefined || entry.directory === null) return null
      if (!isShareableSkillSource(entry.source)) return null
      return entry.directory
    },
  }
}
