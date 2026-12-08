import { describe, expect, it } from 'vitest'
import { compareVersions, isValidRange, parseVersion, satisfies } from '../src/host/semver'

describe('parseVersion', () => {
  it('accepts strict SemVer and records the prerelease parts', () => {
    expect(parseVersion('0.2.2-rc.1')).toEqual({ major: 0, minor: 2, patch: 2, prerelease: ['rc', 1] })
    expect(parseVersion('1.0.0+build.5')).toMatchObject({ major: 1, minor: 0, patch: 0 })
  })

  it('refuses loose or partial versions', () => {
    for (const value of ['1', '1.2', 'v1.2.3', '01.2.3', '', '1.2.3.4']) {
      expect(parseVersion(value), value).toBeNull()
    }
  })
})

describe('satisfies', () => {
  it('matches a caret range inside a 0.x line only up to the minor', () => {
    expect(satisfies('0.2.5', '^0.2.2-rc.1')).toBe(true)
    expect(satisfies('0.3.0', '^0.2.2-rc.1')).toBe(false)
    expect(satisfies('1.4.0', '^1.2.3')).toBe(true)
    expect(satisfies('2.0.0', '^1.2.3')).toBe(false)
  })

  it('admits a prerelease when its release satisfies the range', () => {
    // DSH ships prerelease runtimes, so a plugin's `>=0.2.0` must not become
    // uninstallable merely because the desktop is an `rc`: the candidate is
    // judged on the version it would be once released, and the range's own
    // bounds still apply.
    expect(satisfies('0.3.0-rc.1', '>=0.2.0')).toBe(true)
    expect(satisfies('0.3.0-rc.1', '>=0.3.0-rc.0')).toBe(true)
    expect(satisfies('0.2.2-rc.1', '^0.2.2-rc.1')).toBe(true)
    // The shape a published theme declared, against the shipped runtime.
    expect(satisfies('0.2.2-rc.1', '>=0.2.0-rc.1 <0.3.0-0')).toBe(true)
    // Bounds still bite, and an exact pin still means the release.
    expect(satisfies('0.3.0-rc.1', '>=0.2.0-rc.1 <0.3.0-0')).toBe(false)
    expect(satisfies('1.0.0-rc.1', '1.0.0')).toBe(false)
  })

  it('supports comparator conjunctions and rejects a malformed range', () => {
    expect(satisfies('1.5.0', '>=1.0.0 <2.0.0')).toBe(true)
    expect(satisfies('2.1.0', '>=1.0.0 <2.0.0')).toBe(false)
    expect(satisfies('1.0.0', 'not-a-range')).toBe(false)
    expect(satisfies('1.0.0', '')).toBe(false)
  })
})

describe('compareVersions', () => {
  it('orders release above prerelease and reports malformed input', () => {
    expect(compareVersions('1.0.0', '1.0.0-rc.1')).toBe(1)
    expect(compareVersions('1.0.0-rc.1', '1.0.0-rc.2')).toBe(-1)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    expect(compareVersions('x', '1.0.0')).toBeNull()
  })
})

describe('isValidRange', () => {
  it('recognizes the ranges the marketplace accepts', () => {
    expect(isValidRange('^0.2.2-rc.1')).toBe(true)
    expect(isValidRange('>=1.0.0 <2.0.0')).toBe(true)
    // A partial version is not a version this parser accepts, so the range is
    // refused rather than silently interpreted as `>=1.0.0`.
    expect(isValidRange('>=1 <2')).toBe(false)
    expect(isValidRange('*')).toBe(true)
    expect(isValidRange('latest')).toBe(false)
  })
})
