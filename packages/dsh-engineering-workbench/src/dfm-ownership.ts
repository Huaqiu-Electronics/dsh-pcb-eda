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
  /** Hide the native window before changing the desired owner. */
  conceal(): void
  /** Called when this tab inherits the HWND after the previous holder hid. */
  reclaim(): void
}

/** Arbitrates which tab may show the one native HQDFM window. */
export class DfmOwnership {
  private readonly owners = new Map<string, DfmOwner>()
  private activeId: string | undefined
  /** All native requests share one queue, regardless of which tab issued them. */
  private chain: Promise<void> = Promise.resolve()

  enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.chain.then(task, task)
    this.chain = next.catch(() => {})
    return next
  }

  /** Join the arbitration; returns the leave function for unmount. */
  join(owner: DfmOwner): () => void {
    this.owners.set(owner.id, owner)
    return () => {
      this.release(owner.id)
      this.owners.delete(owner.id)
    }
  }

  /** Select the desired owner, hiding any previous dataset until activation succeeds. */
  claim(ownerId: string): void {
    const previous = this.activeId === undefined ? undefined : this.owners.get(this.activeId)
    const concealed = previous ?? this.owners.get(ownerId)
    concealed?.conceal()
    this.activeId = ownerId
  }

  /**
   * Release the HWND when `ownerId` goes off screen or fails.
   *
   * If another DFM tab is still visible, it inherits the desired claim
   * immediately; its dataset must reload before the window becomes visible.
   * @returns `true` when another visible owner reclaimed the HWND.
   */
  release(ownerId: string): boolean {
    if (this.activeId !== ownerId) return false
    this.owners.get(ownerId)?.conceal()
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
