/**
 * Share eligibility.
 *
 * The classification is taken from DSH's **own** bundle source metadata
 * (`BundleInfo.source`, `official`, `availability`), never from a guess about
 * what a resolved runtime directory looks like (spec §8 "Do not assume the
 * resolved runtime directory is the original distributable package").
 *
 * Initial policy, verbatim from the spec:
 *
 * | source                                     | verdict                        |
 * | ------------------------------------------ | ------------------------------ |
 * | registry package, distributable identity   | potentially eligible           |
 * | Git install                                | only with revision + permission |
 * | `link:` development checkout               | not eligible                   |
 * | `file:` installation                       | not eligible by default        |
 * | installation-owned / bundled / system      | not eligible                   |
 * | unknown                                    | unsupported — never guessed    |
 *
 * "Potentially" is the important word for the registry case: eligibility only
 * says the *source* is shareable. The artifact itself must still be resolved
 * and pass `package-service`'s distributable-identity check before a ZIP is
 * built, which is why {@link ShareEligibility} carries a reason rather than a
 * promise.
 *
 * @module @huaqiu/dsh-plugin-market/host/eligibility
 */
import type { BundleSourceKind, DisplayNotice, ShareEligibility } from '../shared/contracts'

/** What DSH reported about one installed bundle, reduced to what matters here. */
export interface EligibilityFacts {
  readonly name: string
  /** Project-maintained shipped optional bundle or on-demand catalog entry. */
  readonly official: boolean
  /** Where the package files come from. */
  readonly availability: 'installation' | 'profile' | 'missing'
  /** Whether the profile declares this dependency. */
  readonly installed: boolean
  /** The installable spec of a profile dependency; absent for shipped bundles. */
  readonly source?: string
  /** Set when DSH refuses persistent management of the bundle. */
  readonly readOnlyReason?: string
}

const GIT_FORMS = /^(?:git\+|git:|github:|gitlab:|bitbucket:|gist:|git@)|^https?:\/\/\S+\/\S+?\/\S+(?:\.git)?(?:#.*)?$/i
const PATH_LIKE = /^(?:[A-Za-z]:[\\/]|\/|\\\\)/
const REGISTRY_SPEC = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*(?:@[A-Za-z0-9.<>=^~*|\s+-]*)?$/

/**
 * Read the *kind* off a `BundleInfo.source` value.
 *
 * The value is a pnpm-acceptable spec produced by DSH's `dependencySpec`:
 * `link:/abs/path`, `file:/abs/path`, an absolute path, a git address, a
 * tarball URL, or `name@range`. Tarball URLs are reported as `git` because the
 * distinction does not change the verdict — both are fetched from somewhere
 * outside a registry and neither carries a verified redistribution grant.
 */
export function classifySource(source: string | undefined): BundleSourceKind {
  const spec = (source ?? '').trim()
  if (spec === '') return 'unknown'
  if (/^link:/i.test(spec)) return 'link'
  if (/^file:/i.test(spec)) return 'file'
  if (PATH_LIKE.test(spec)) return 'file'
  if (GIT_FORMS.test(spec)) return 'git'
  if (/^https?:\/\//i.test(spec)) return 'git'
  if (REGISTRY_SPEC.test(spec)) return 'registry'
  return 'unknown'
}

const REASONS: Readonly<Record<BundleSourceKind, DisplayNotice>> = Object.freeze({
  registry: { code: 'eligibility.registry', text: 'installed from a registry package, which can be packaged for sharing' },
  market: { code: 'eligibility.market', text: 'installed from the Huaqiu marketplace' },
  link: { code: 'eligibility.link', text: 'this is a development checkout linked into the profile, not a distributable package' },
  file: { code: 'eligibility.file', text: 'this was installed from a local directory and has no distributable identity' },
  git: { code: 'eligibility.git', text: 'this was installed from Git; its exact revision and redistribution permission cannot be verified here' },
  bundled: { code: 'eligibility.bundled', text: 'this plugin is supplied by the DSH installation and is not shared by users' },
  unknown: { code: 'eligibility.unknown', text: 'the profile does not declare where this plugin came from' },
})

/**
 * Decide whether an installed plugin may be shared.
 *
 * A reason is always present — an ineligible plugin that says only "not
 * eligible" leaves the user guessing. The Host keeps the English sentence as a
 * fallback; the Share panel resolves `reasonCode` in the host language.
 */
export function evaluateShareEligibility(facts: EligibilityFacts): ShareEligibility {
  if (!facts.installed) {
    return {
      eligible: false,
      kind: 'unknown',
      reason: 'this plugin is not installed in the current profile',
      reasonCode: 'eligibility.notInstalled',
    }
  }
  // Bundled and installation-owned copies are the build's, not the user's: a
  // user cannot redistribute the desktop's own runtime.
  if (facts.official || facts.availability === 'installation') {
    return { eligible: false, kind: 'bundled', reason: REASONS.bundled.text, reasonCode: REASONS.bundled.code }
  }
  const kind = classifySource(facts.source)
  return { eligible: kind === 'registry', kind, reason: REASONS[kind].text, reasonCode: REASONS[kind].code }
}
