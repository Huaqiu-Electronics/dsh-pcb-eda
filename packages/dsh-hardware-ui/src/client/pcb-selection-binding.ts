import type { boardProto } from '@huaqiu/kicad-sexpr-parser'

export type PcbSelectionKind = 'pcb-footprint' | 'pcb-track' | 'pcb-pad' | 'pcb-via'

export interface PcbSelectionRef<Kind extends PcbSelectionKind = PcbSelectionKind> {
  readonly kind: Kind
  readonly id: string
}

export interface PcbFootprintItem extends PcbSelectionRef<'pcb-footprint'> {
  readonly reference: string
  readonly value: string
  readonly data: boardProto.I_Footprint
}

export type PcbSelectionItem =
  | PcbFootprintItem
  | (PcbSelectionRef<'pcb-track'> & {
    readonly data: boardProto.I_LineSegment | boardProto.I_ArcSegment
  })
  | (PcbSelectionRef<'pcb-pad'> & {
    readonly footprintId: string
    readonly reference: string
    readonly data: boardProto.I_Pad
  })
  | (PcbSelectionRef<'pcb-via'> & { readonly data: boardProto.I_Via })

export function pcbSelectionLabel(item: PcbSelectionItem): string {
  switch (item.kind) {
    case 'pcb-footprint': {
      return item.reference || item.id
    }
    case 'pcb-track': {
      return 'Track · ' + item.data.layer
    }
    case 'pcb-pad': {
      return (item.reference || 'Footprint') + ' pad ' + (item.data.number || 'unnumbered')
    }
    case 'pcb-via': {
      return 'Via · ' + item.data.layers.join(', ')
    }
  }
}

export type PcbSelectionOperation =
  | { readonly mode: 'replace' | 'add'; readonly items: readonly PcbSelectionItem[] }
  | { readonly mode: 'remove'; readonly items: readonly PcbSelectionRef[] }

export interface PcbSelectionSnapshot {
  readonly scope: { readonly sessionId: string; readonly boardId: string }
  readonly selectionRevision: number
  readonly items: readonly PcbSelectionItem[]
}

interface PreviewRegistration {
  readonly scope: PcbSelectionSnapshot['scope']
  activate(): Promise<void>
  commit(operation: PcbSelectionOperation): Promise<PcbSelectionSnapshot>
  subscribe(listener: (snapshot: PcbSelectionSnapshot) => void): () => void
  close(): void
}

export interface PcbSelectionBinding {
  registerPreview(input: { sessionId: string; resource: string }): Promise<PreviewRegistration>
  appendSelectionDraft(sessionId: string, prompt: string, snapshot: PcbSelectionSnapshot): Promise<void>
}

export interface PcbSelectionRequest {
  readonly binding: PcbSelectionBinding
  readonly sessionId: string
  readonly resource: string
  readonly onError?: (error: unknown) => void
  readonly onCommitted?: () => void
}

interface RendererSelection {
  applySelection(items: readonly PcbSelectionRef[]): void
  listItems(): readonly PcbSelectionItem[]
  setBoxSelectionKinds?(kinds: readonly PcbSelectionKind[]): void
}

export interface MountedPcbSelection {
  getSnapshot(): PcbSelectionSnapshot | undefined
  listItems(): readonly PcbSelectionItem[]
  activate(): void
  commit(operation: PcbSelectionOperation): void
  setBoxSelectionKinds?: (kinds: readonly PcbSelectionKind[]) => void
  subscribe(listener: (snapshot: PcbSelectionSnapshot) => void): () => void
}

export function findPcbSelectionBinding(get: ((key: string) => unknown) | undefined): PcbSelectionBinding | undefined {
  const value = get?.('ecadPreviewSelectionBinding')
  if (
    typeof value !== 'object' ||
    value === null ||
    !('registerPreview' in value) ||
    typeof value.registerPreview !== 'function'
  ) {
    return undefined
  }
  return value as PcbSelectionBinding
}

export async function openPcbSelection(request: PcbSelectionRequest | undefined, signal: AbortSignal) {
  if (request === undefined || signal.aborted) {
    return undefined
  }

  const report = (error: unknown): void => {
    if (!signal.aborted) {
      request.onError?.(error)
    }
  }
  const registration = await request.binding.registerPreview({
    sessionId: request.sessionId,
    resource: request.resource,
  }).catch((error: unknown) => {
    report(error)
    return undefined
  })
  if (registration === undefined) {
    return undefined
  }
  if (signal.aborted) {
    registration.close()
    return undefined
  }

  let closed = false
  const events = new AbortController()
  let unsubscribe: (() => void) | undefined
  let current: PcbSelectionSnapshot | undefined
  const listeners = new Set<(snapshot: PcbSelectionSnapshot) => void>()
  const close = (): void => {
    if (closed) {
      return
    }
    closed = true
    signal.removeEventListener('abort', close)
    events.abort()
    unsubscribe?.()
    listeners.clear()
    registration.close()
  }
  signal.addEventListener('abort', close, { once: true })

  const commit = (operation: PcbSelectionOperation): void => {
    if (!closed) {
      void registration.commit(operation).then(() => {
        if (!closed) {
          request.onCommitted?.()
        }
      }, report)
    }
  }

  return {
    renderOptions: { onCommit: commit },
    close,
    connect(rendered: object, canvas: HTMLCanvasElement): MountedPcbSelection | undefined {
      if (closed || !('selection' in rendered) || rendered.selection === undefined) {
        close()
        return undefined
      }
      const selection = rendered.selection as RendererSelection
      unsubscribe = registration.subscribe((snapshot) => {
        if (closed) {
          return
        }
        current = snapshot
        selection.applySelection(snapshot.items)
        for (const listener of listeners) {
          listener(snapshot)
        }
      })
      const activate = (): void => {
        if (!closed) {
          void registration.activate().catch(report)
        }
      }
      canvas.addEventListener('pointerdown', activate, { signal: events.signal })
      canvas.addEventListener('focus', activate, { signal: events.signal })
      return {
        getSnapshot: () => current,
        listItems: () => selection.listItems(),
        activate,
        commit,
        ...(typeof selection.setBoxSelectionKinds === 'function'
          ? { setBoxSelectionKinds: selection.setBoxSelectionKinds.bind(selection) }
          : {}),
        subscribe(listener) {
          listeners.add(listener)
          if (current !== undefined) {
            listener(current)
          }
          return () => {
            listeners.delete(listener)
          }
        },
      }
    },
  }
}
