/**
 * Fixture adapter.
 *
 * The reconciliation rules are the part of this feature that can quietly destroy a
 * purchase decision, so they need to be testable without KiCad installed, without
 * a project on disk, and without a CLI. This adapter reads a JSON fixture with the
 * same shape an extraction has, and nothing else.
 *
 * A fixture is either an `ExtractResult` (`{components, designFingerprint,
 * complete}`) or a bare component list, which keeps hand-written test data short.
 *
 * @module
 */

import type { AdapterCall, AdapterProject, EdaAdapter } from '../adapter'
import type { BoardPosition } from '../order'
import type { ExtractResult, ExtractedComponent } from '../reconcile'

export interface Fixture {
  components: ExtractedComponent[]
  designFingerprint?: string
  extractedAt?: string
  complete?: boolean
  positions?: BoardPosition[]
}

/** Accept both the full shape and a bare component list. */
export function fixtureOf(value: Fixture | ExtractedComponent[]): Fixture {
  return Array.isArray(value) ? { components: value } : value
}

export class FixtureAdapter implements EdaAdapter {
  readonly id = 'fixture'
  private readonly fixture: Fixture
  private readonly now: () => string

  constructor(fixture: Fixture | ExtractedComponent[], now: () => string = () => new Date().toISOString()) {
    this.fixture = fixtureOf(fixture)
    this.now = now
  }

  async extractComponents(_project: AdapterProject, _call?: AdapterCall): Promise<ExtractResult> {
    return {
      components: this.fixture.components,
      designFingerprint: this.fixture.designFingerprint
        ?? JSON.stringify(this.fixture.components.map(component => component.attributes.designator)),
      extractedAt: this.fixture.extractedAt ?? this.now(),
      complete: this.fixture.complete ?? true,
    }
  }

  async extractPositions(): Promise<BoardPosition[]> {
    return this.fixture.positions ?? []
  }
}

/**
 * An adapter that cannot read anything.
 *
 * Used when no EDA tool is configured: the BOM stays readable and editable, and
 * the panel says why it cannot be refreshed, instead of showing an empty BOM as if
 * the design had been deleted.
 */
export class UnavailableAdapter implements EdaAdapter {
  readonly id = 'unavailable'

  constructor(private readonly reason: string) {}

  async extractComponents(): Promise<ExtractResult> {
    throw new Error(this.reason)
  }

  async extractPositions(): Promise<BoardPosition[]> {
    return []
  }
}
