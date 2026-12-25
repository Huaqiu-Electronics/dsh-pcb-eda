/**
 * Ownership of the single embedded HQDFM window across multiple DFM tabs.
 *
 * The desktop shell owns one HQDFM process and one attached HWND; its IPC has
 * no tab identity. Several DFM tabs therefore share it, and only the tab that
 * currently holds the claim may show, move or hide the native window. Each tab
 * still owns its own exported Gerber dataset, independent of the HWND claim.
 *
 * This module is deliberately DOM-free so the arbitration policy can be
 * unit-tested without an Electron host.
 */

/** One mounted DFM tab participating in the shared-HWND arbitration. */
export interface DfmOwner {
  readonly id: string
  /** Whether this tab is currently on screen. */
  visible(): boolean
  /** Called when this tab inherits the HWND after the previous holder hid. */
  reclaim(): void
}

/** Arbitrates which tab may show the one native HQDFM window. */
export class DfmOwnership {
  private readonly owners = new Map<string, DfmOwner>()
  private activeId: string | undefined

  /** Join the arbitration; returns the leave function for unmount. */
  join(owner: DfmOwner): () => void {
    this.owners.set(owner.id, owner)
    return () => {
      this.owners.delete(owner.id)
      this.release(owner.id)
    }
  }

  /** Record that `ownerId` now holds the HWND. */
  claim(ownerId: string): void {
    this.activeId = ownerId
  }

  /**
   * Release the HWND when `ownerId` goes off screen or fails.
   *
   * If another DFM tab is still visible, it inherits the claim immediately so
   * switching between docked/split panes never leaves the native window blank.
   * @returns `true` when another visible owner reclaimed the HWND.
   */
  release(ownerId: string): boolean {
    if (this.activeId !== ownerId) return false
    this.activeId = undefined
    const next = [...this.owners.values()].find(owner => owner.id !== ownerId && owner.visible())
    if (next !== undefined) {
      this.activeId = next.id
      next.reclaim()
      return true
    }
    return false
  }

  get activeOwner(): string | undefined { return this.activeId }
  /** True only when no DFM tab is mounted anywhere in this client. */
  get empty(): boolean { return this.owners.size === 0 }
}

/** One process-wide arbiter; mirrors the single HQDFM host in Electron main. */
export const dfmOwnership = new DfmOwnership()
