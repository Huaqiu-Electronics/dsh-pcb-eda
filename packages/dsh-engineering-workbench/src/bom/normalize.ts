/**
 * Comparison rules for design data.
 *
 * The only normalization allowed is *representation*: whitespace and letter case
 * of a designator, because a designator is a label. Values are never normalized —
 * `10K`, `10 kΩ` and `10000` are three different strings and may be three
 * different orderable parts, and `1M` (mega) versus `1m` (milli) is a factor of
 * 10^9 that no heuristic may paper over. The design's own text is what the
 * engineer wrote; this module compares it, it does not rewrite it.
 *
 * @module
 */

import type { CandidateRecord, DesignAttributes } from './model'

/** The comparable form of a designator: case and surrounding space removed. */
export function designatorKey(designator: string): string {
  return designator.trim().replace(/\s+/g, '').toUpperCase()
}

/**
 * Designator tokens in a free-form label.
 *
 * Used only for manual components, whose label an engineer may type as
 * `R1, R2` when one purchased part stands in for several references. It is not
 * used to split a design component: a design component has exactly one
 * designator, and an adapter is responsible for collapsing multi-unit symbols.
 */
export function designatorTokens(label: string): string[] {
  const seen = new Set<string>()
  for (const token of label.split(/[,，;；\s]+/u)) {
    const key = designatorKey(token)
    if (key !== '') seen.add(key)
  }
  return [...seen]
}

/**
 * Board order: `R2` before `R10`.
 *
 * A pure string sort puts `R10` first, which reads as a bug to every hardware
 * engineer. This compares digit runs numerically and everything else
 * case-insensitively, and is stable for equal keys.
 */
export function compareDesignators(a: string, b: string): number {
  const left = a.match(/\d+|\D+/gu) ?? [a]
  const right = b.match(/\d+|\D+/gu) ?? [b]
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const x = left[index]
    const y = right[index]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const xn = /^\d+$/.test(x)
    const yn = /^\d+$/.test(y)
    if (xn && yn) {
      const difference = Number(x) - Number(y)
      if (difference !== 0) return difference
      continue
    }
    const difference = x.toLowerCase().localeCompare(y.toLowerCase())
    if (difference !== 0) return difference
  }
  return a.localeCompare(b)
}

/** Sort designators into board order. */
export function sortDesignators(designators: readonly string[]): string[] {
  return [...designators].sort(compareDesignators)
}

/**
 * The comparable form of a footprint.
 *
 * `Resistor_SMD:R_0603_1608Metric` and `R_0603_1608Metric` name the same
 * footprint in the same library; the library prefix and the case of the name
 * carry no purchasing meaning. Nothing else is stripped: the size in the name is
 * what distinguishes `0603` from `0603_1608Metric` variants that differ in
 * courtyard, and merging those would be wrong.
 */
export function footprintKey(footprint: string): string {
  const trimmed = footprint.trim()
  const afterLibrary = trimmed.includes(':') ? trimmed.slice(trimmed.lastIndexOf(':') + 1) : trimmed
  return afterLibrary.trim().toLowerCase()
}

/** The comparable form of a value: internal whitespace collapsed, case kept. */
export function valueKey(value: string): string {
  return value.trim().replace(/\s+/gu, ' ')
}

/** The comparable form of an MPN: case and space are not meaningful there. */
export function mpnKey(mpn: string | undefined): string {
  return (mpn ?? '').trim().replace(/\s+/gu, '').toUpperCase()
}

/** The comparable form of a manufacturer name. */
export function manufacturerKey(manufacturer: string | undefined): string {
  return (manufacturer ?? '').trim().replace(/\s+/gu, ' ').toLowerCase()
}

/**
 * Whether two components describe the same purchasing requirement.
 *
 * Used by grouping, and by reconciliation as the "clear semantic match" test when
 * a designator disappears: same value and same footprint, both compared by their
 * own keys. Description is deliberately excluded — it is a library field that
 * changes without any procurement meaning.
 */
export function sameRequirement(a: DesignAttributes, b: DesignAttributes): boolean {
  return valueKey(a.value) === valueKey(b.value)
    && footprintKey(a.footprint) === footprintKey(b.footprint)
}

/** A stable, human-readable key for logging and for test fixtures. */
export function requirementKey(attributes: DesignAttributes): string {
  return JSON.stringify([valueKey(attributes.value), footprintKey(attributes.footprint)])
}

/**
 * An opaque, stable hash for derived ids.
 *
 * Groups are derived on every read, on the host and in the browser, so their ids
 * have to be reproducible without a crypto implementation. Two mixed FNV-style
 * lanes give 64 bits of hex — collision risk is not a correctness question here,
 * because a group is always identified by its member set and only *labelled* by
 * this id.
 */
export function hash64(input: string): string {
  let low = 0x811c9dc5
  let high = 0x01000193
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index)
    low = Math.imul(low ^ code, 16_777_619) >>> 0
    high = Math.imul(high + code, 2_246_822_519) >>> 0
  }
  return low.toString(16).padStart(8, '0') + high.toString(16).padStart(8, '0')
}

/**
 * The id a candidate is addressed by.
 *
 * A candidate is a catalogue result, not a stored row with its own key, so its id
 * is derived from the only thing that identifies a part: manufacturer plus MPN.
 * The renderer can therefore name a candidate in `rejectCandidate` without the
 * host having to mint ids for a transient list.
 */
export function candidateIdOf(
  candidate: Pick<CandidateRecord, 'mpn' | 'manufacturerId' | 'manufacturer'>,
): string {
  const manufacturer = (candidate.manufacturerId || candidate.manufacturer || '').trim().toLowerCase()
  return `c_${hash64(`${manufacturer}|${candidate.mpn.trim().toUpperCase()}`)}`
}
