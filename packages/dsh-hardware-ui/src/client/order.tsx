/**
 * Order Placing destination.
 *
 * The panel never prices anything and never keeps its own order backend. It
 * prepares the fabrication package with `kicad-cli` through the host, shows
 * exactly which files and which board facts the upload carries, and then
 * uploads on the click itself — one click, one real order. The URL shown
 * afterwards is the backend's own URL, passed through.
 */
import { createElement, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { isAbortError } from './ecad.js'
import { COPY } from './copy.js'
import {
  loadOrderConfig, messageOf, placeOrder, placeSmtOrder, prepareFabrication,
  type FabricationProjection, type OrderConfigInfo, type PlacedOrder,
} from './transport.js'
import { openOrderPage } from './order-page.js'
import {
  buttonStyle, C, cardStyle, disabled, dotStyle, MUTED, MONO, MONO_TEXT, pillStyle, R, SECTION_TITLE, SELECT,
} from './theme.js'

export interface OrderPanelProps {
  readonly boardPath: string
  readonly boardTitle: string
  readonly schematicPath?: string
  /** Workspace root of the session showing this panel; the base for relative paths. */
  readonly workspaceRoot?: string
  /** DSH session the panel belongs to, used to scope host-side discovery. */
  readonly session?: string
  readonly configured: boolean
  /**
   * Operation the user already chose (Place Order view).
   *
   * It places that order as soon as the package and the account are ready,
   * because choosing the operation *is* the click there. The card stays visible
   * and its button reads busy while the upload runs.
   */
  readonly focus?: 'pcb' | 'smt'
  /**
   * Batch the Workbench BOM states for this board, carried by `Quote and order ↗`.
   *
   * The Order page opens at this count instead of `DEFAULT_QUANTITY`, so a board
   * the Workbench shows at 生产套数 5 quotes and orders 5 boards — and the PCBA
   * snapshot does not silently rewrite the BOM's assembly quantity to 20.
   */
  readonly assemblyQty?: number
}

const QUANTITIES = [5, 20, 100] as const
/** The batch the page opens at when no caller named one. */
const DEFAULT_QUANTITY = 20

/** A carried assembly quantity, kept only when it is a positive whole number. */
function carriedQuantity(assemblyQty: number | undefined): number {
  return assemblyQty !== undefined && Number.isSafeInteger(assemblyQty) && assemblyQty > 0
    ? assemblyQty
    : DEFAULT_QUANTITY
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function specRows(facts: FabricationProjection['facts']): { label: string; value: string }[] {
  return [
    { label: COPY.order.layers, value: COPY.order.layersValue(facts.layers) },
    { label: COPY.order.outline, value: `${facts.widthMm.toFixed(1)} × ${facts.heightMm.toFixed(1)} mm` },
    { label: COPY.order.thickness, value: `${facts.thicknessMm.toFixed(2)} mm` },
    { label: COPY.order.minTrace, value: facts.minTrackMm === undefined ? COPY.order.defaultValue : `${facts.minTrackMm.toFixed(2)} mm` },
    { label: COPY.order.minDrill, value: facts.minViaDrillMm === undefined ? COPY.order.defaultValue : `${facts.minViaDrillMm.toFixed(2)} mm` },
    { label: COPY.order.outerCopper, value: COPY.order.copperValue(facts.outerOz ?? 1) },
  ]
}

const SPEC_GRID: CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(88px, 1fr))', gap: 6,
}
const SPEC_CELL: CSSProperties = {
  border: `1px solid ${C.borderSoft}`, borderRadius: R.md, background: C.base,
  padding: '5px 7px', display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0,
}
const SPEC_LABEL: CSSProperties = { fontSize: 9.5, color: C.text3, letterSpacing: 0.2 }
const SPEC_VALUE: CSSProperties = { fontSize: 11, ...MONO_TEXT, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
const ROW: CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', minWidth: 0 }
const SPREAD: CSSProperties = { ...ROW, justifyContent: 'space-between' }
const TAG: CSSProperties = {
  fontSize: 9.5, fontWeight: 600, letterSpacing: 0.6, padding: '1px 5px', borderRadius: R.sm,
  border: '1px solid currentColor', fontFamily: MONO,
}
const LINK: CSSProperties = {
  color: C.info, fontSize: 11, fontFamily: MONO, wordBreak: 'break-all', textDecoration: 'underline',
  textUnderlineOffset: 2,
}

/** One workflow card: what it will do, what it needs, and its action. */
function workflowCard(input: {
  readonly tag: string
  readonly tagColor: string
  readonly title: string
  readonly subtitle: string
  readonly details: readonly { label: string; value: string }[]
  readonly action: string
  readonly onAction: () => void
  readonly busy: boolean
  /** Another order is in flight: both cards wait, not just the pressed one. */
  readonly locked?: boolean
  readonly blocked?: string
}): ReactNode {
  const blocked = input.blocked !== undefined
  const off = blocked || input.busy || input.locked === true
  return createElement(
    'div',
    { style: cardStyle({ gap: 9 }), 'data-hardware-order-card': input.tag.toLowerCase() },
    createElement(
      'div',
      { style: { ...ROW, gap: 7 } },
      createElement('span', { style: { ...TAG, color: input.tagColor } }, input.tag),
      createElement('span', { style: { fontSize: 12, fontWeight: 600, color: C.text, minWidth: 0 } }, input.title),
    ),
    createElement('p', { style: MUTED }, input.subtitle),
    createElement(
      'div',
      { style: SPEC_GRID },
      ...input.details.map(detail => createElement(
        'div',
        { key: detail.label, style: SPEC_CELL },
        createElement('span', { style: SPEC_LABEL }, detail.label),
        createElement('span', { style: SPEC_VALUE, title: detail.value }, detail.value),
      )),
    ),
    blocked
      ? createElement('p', { style: { ...MUTED, color: C.warn } }, input.blocked ?? '')
      : null,
    createElement(
      'button',
      {
        type: 'button', style: { ...buttonStyle('primary'), width: '100%', ...disabled(off) },
        disabled: off,
        'data-hardware-order-action': input.tag.toLowerCase(),
        onClick: input.onAction,
      },
      input.busy ? COPY.order.submitting : input.action,
    ),
  )
}

export function OrderPanel(props: OrderPanelProps): ReactNode {
  const { boardPath, boardTitle, schematicPath, workspaceRoot, session, configured, focus, assemblyQty } = props
  const [config, setConfig] = useState<OrderConfigInfo>()
  const [prepared, setPrepared] = useState<FabricationProjection>()
  const [preparing, setPreparing] = useState(false)
  const [message, setMessage] = useState<string>()
  const carried = carriedQuantity(assemblyQty)
  const [quantity, setQuantity] = useState<number>(carried)
  const choices = useMemo(
    () => [...new Set<number>([...QUANTITIES, carried])].sort((a, b) => a - b),
    [carried],
  )
  const [placing, setPlacing] = useState<'pcb' | 'smt'>()
  const [placed, setPlaced] = useState<PlacedOrder>()
  const [copied, setCopied] = useState(false)
  const [reopening, setReopening] = useState(false)
  const live = useRef(true)
  /** One in-flight upload at a time, checked before React can re-render. */
  const uploading = useRef(false)
  /** `${boardPath}:${kind}` already auto-placed, so a requote cannot upload twice. */
  const autoPlaced = useRef<string>()

  useEffect(() => {
    live.current = true
    return () => { live.current = false }
  }, [])

  const submit = async (kind: 'pcb' | 'smt'): Promise<void> => {
    // One upload at a time: a double click must not create two orders, and the
    // guard is a ref so it holds before React re-renders the disabled card.
    if (uploading.current) return
    uploading.current = true
    setPlacing(kind)
    setMessage(undefined)
    try {
      // Two different orders, two different sources: a PCB order is a gerber
      // upload, while PCBA is the workbench's stored BOM snapshot. Nothing here
      // re-exports a schematic for assembly.
      const result = kind === 'pcb'
        ? await placeOrder('pcb', {
          path: boardPath,
          ...(schematicPath === undefined ? {} : { schematic: schematicPath }),
          ...(workspaceRoot === undefined ? {} : { cwd: workspaceRoot }),
          ...(session === undefined ? {} : { session }),
          quantity,
        }, undefined)
        : await placeSmtOrder({
          board: boardPath,
          ...(workspaceRoot === undefined ? {} : { cwd: workspaceRoot }),
          ...(session === undefined ? {} : { session }),
          quantity,
        }, undefined)
      setPlaced(result)
      // The order exists from here on; show it where the user is working.
      openOrderPage(result.orderUrl)
    } catch (error) {
      setMessage(messageOf(error))
    } finally {
      uploading.current = false
      setPlacing(undefined)
    }
  }

  // A user who picked PCBA in the Place Order view has already made the choice:
  // the order is placed as soon as the package and the account are ready, with
  // the same single upload path the card uses. The key keeps a second render
  // (or a requote) from uploading twice for one visit.
  useEffect(() => {
    if (focus === undefined || prepared === undefined || !live.current) return
    if (config?.hasToken !== true || placing !== undefined) return
    const key = `${boardPath}:${focus}`
    if (autoPlaced.current === key) return
    autoPlaced.current = key
    void submit(focus)
  }, [focus, prepared, config, boardPath, placing])

  useEffect(() => {
    loadOrderConfig()
      .then((value) => { if (live.current) setConfig(value) })
      .catch((error: unknown) => { if (live.current) setMessage(messageOf(error)) })
  }, [])

  // Preparing the package is local: gerbers, drill files and CSVs come from the
  // saved board. Nothing leaves the machine until the user clicks an order card.
  useEffect(() => {
    if (!configured) {
      setPrepared(undefined)
      return
    }
    const controller = new AbortController()
    setPreparing(true)
    setMessage(undefined)
    setPlaced(undefined)
    prepareFabrication(boardPath, schematicPath, workspaceRoot, controller.signal, session)
      .then((value) => { if (!controller.signal.aborted) setPrepared(value) })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return
        setMessage(messageOf(error))
      })
      .finally(() => { if (!controller.signal.aborted) setPreparing(false) })
    return () => { controller.abort() }
  }, [boardPath, schematicPath, workspaceRoot, session, configured])

  const facts = prepared?.facts
  const specs = useMemo(() => (facts === undefined ? [] : specRows(facts)), [facts])

  const copy = async (): Promise<void> => {
    if (placed === undefined) return
    try {
      await navigator.clipboard.writeText(placed.orderUrl)
      setCopied(true)
      setTimeout(() => { setCopied(false) }, 1600)
    } catch {
      setCopied(false)
    }
  }

  const reopen = async (): Promise<void> => {
    if (placed === undefined) return
    setReopening(true)
    setMessage(undefined)
    try {
      openOrderPage(placed.orderUrl)
      setPlaced({ ...placed, launched: true, status: 'launched' })
    } catch (error) {
      setMessage(messageOf(error))
    } finally {
      setReopening(false)
    }
  }

  const zipSize = prepared === undefined ? undefined : formatBytes(prepared.archive.zipBytes)
  const tokenReady = config?.hasToken ?? false

  const header = createElement(
    'div',
    { style: { display: 'flex', flexDirection: 'column', gap: 3 } },
    createElement(
      'div',
      { style: SPREAD },
      createElement(
        'h3',
        { style: { margin: 0, fontSize: 13, fontWeight: 600, color: C.text, display: 'flex', alignItems: 'center', gap: 6 } },
        createElement('span', { style: dotStyle(C.accent) }),
        COPY.order.title,
      ),
      preparing
        ? createElement('span', { style: pillStyle('info') }, COPY.order.packaging)
        : prepared !== undefined
          ? createElement('span', { style: pillStyle('ok') }, COPY.order.packageReady)
          : createElement('span', { style: pillStyle(configured ? 'muted' : 'warn') }, configured ? COPY.order.packagePending : COPY.viewer.kicadMissing),
    ),
    createElement('p', { style: { ...MUTED, ...MONO_TEXT, fontSize: 10.5 } }, boardTitle),
  )

  const packageCard = createElement(
    'div',
    { style: cardStyle() },
    createElement('div', { style: SPREAD },
      createElement('span', { style: SECTION_TITLE }, COPY.order.packageCard),
      prepared === undefined
        ? null
        : createElement('span', { style: pillStyle('muted') }, COPY.order.packageFiles(prepared.archive.files.length, zipSize ?? '')),
    ),
    prepared === undefined
      ? createElement('p', { style: MUTED },
        preparing ? COPY.order.packageRunning : COPY.order.packageNotPrepared)
      : createElement(
        'div',
        {
          style: {
            display: 'flex', flexWrap: 'wrap', gap: 4, maxHeight: 74, overflow: 'auto',
            border: `1px solid ${C.borderSoft}`, borderRadius: R.md, padding: 6, background: C.base,
          },
        },
        ...prepared.archive.files.map(file => createElement(
          'span',
          { key: file.name, style: { ...pillStyle('muted'), fontSize: 9.5, padding: '0 5px' }, title: `${file.name} · ${formatBytes(file.bytes)}` },
          file.name,
        )),
      ),
  )

  const pcbCard = workflowCard({
    tag: 'PCB',
    tagColor: C.ok,
    title: COPY.order.pcbTitle,
    subtitle: prepared === undefined
      ? COPY.order.pcbSubtitle
      : COPY.order.pcbSummary(prepared.archive.zipName, prepared.archive.files.length, zipSize ?? ''),
    details: specs.length === 0
      ? [{ label: COPY.order.boardFile, value: boardTitle }]
      : specs,
    action: COPY.order.pcbAction,
    onAction: () => { void submit('pcb') },
    busy: placing === 'pcb',
    locked: placing !== undefined && placing !== 'pcb',
    ...(configured && prepared !== undefined
      ? tokenReady ? {} : { blocked: COPY.order.signInToOrder }
      : { blocked: configured ? COPY.order.waitingForPackage : COPY.order.configureToPackage }),
  })

  // The PCBA card shows where its parts come from, not a second export's counts:
  // the BOM is prepared and checked on the click, and any blocker comes back in
  // `message` with the designators it applies to.
  const smtCard = workflowCard({
    tag: 'PCBA',
    tagColor: C.info,
    title: COPY.order.smtTitle,
    subtitle: COPY.order.smtSubtitle,
    details: [
      { label: COPY.order.bomSource, value: COPY.order.bomSourceValue },
      { label: COPY.order.credential, value: tokenReady ? COPY.order.signedIn : COPY.order.signedOut },
    ],
    action: COPY.order.smtAction,
    onAction: () => { void submit('smt') },
    busy: placing === 'smt',
    locked: placing !== undefined && placing !== 'smt',
    ...(schematicPath === undefined
      ? { blocked: COPY.order.selectRootSchematic }
      : tokenReady
        ? {}
        : { blocked: COPY.order.signInToOrderSmt }),
  })

  const agentHint = createElement(
    'div',
    { style: { ...ROW, gap: 4, paddingTop: 2 } },
    createElement('span', { style: { fontSize: 10, color: C.text3 } }, COPY.order.agentEntryPoints),
    ...['quote_pcb', 'place_pcb_order', 'quote_smt', 'place_smt_order'].map(name => createElement(
      'span', { key: name, style: { ...pillStyle('muted'), fontSize: 9.5 } }, name,
    )),
  )

  const resultCard = placed === undefined ? null : createElement(
    'div',
    { style: cardStyle({ borderColor: 'rgba(52,211,153,0.4)' }), 'data-hardware-order-result': placed.kind },
    createElement('div', { style: SPREAD },
      createElement('span', { style: SECTION_TITLE },
        placed.kind === 'pcb' ? COPY.order.resultTitlePcb : COPY.order.resultTitleSmt),
      createElement('span', { style: pillStyle(placed.launched ? 'ok' : 'muted') },
        placed.launched ? COPY.order.resultLaunched : COPY.order.resultReady),
    ),
    // The host sends its own English sentence in `placed.message`; the visible
    // copy is derived here so the panel speaks one language. The host string is
    // kept on the object for tooling, not rendered.
    createElement('p', { style: MUTED },
      placed.launched
        ? COPY.order.resultLaunchedMessage(placed.kind === 'pcb' ? 'PCB' : COPY.order.smtShort)
        : COPY.order.resultReadyMessage(placed.kind === 'pcb' ? 'PCB' : COPY.order.smtShort)),
    createElement('a', {
      style: LINK, href: placed.orderUrl, target: '_blank', rel: 'noreferrer noopener',
      'data-hardware-order-url': true,
      // Left clicks go through the same opener as the button, so the order
      // stays in DSH's Browser tab instead of opening a separate browser window.
      onClick: (event: { preventDefault: () => void }) => {
        event.preventDefault()
        openOrderPage(placed.orderUrl)
      },
    }, placed.orderUrl),
    createElement('p', { style: { ...MUTED, fontSize: 10 } }, COPY.order.resultNote),
    createElement('div', { style: ROW },
      createElement('button', {
        type: 'button',
        style: { ...buttonStyle('primary'), ...disabled(reopening) },
        disabled: reopening,
        'data-hardware-order-reopen': true,
        onClick: () => { void reopen() },
      }, reopening ? COPY.order.opening : COPY.order.openInBrowser),
      createElement('button', { type: 'button', style: buttonStyle('secondary'), onClick: () => { void copy() } },
        copied ? COPY.order.copied : COPY.order.copyUrl),
      createElement('span', { style: { ...MUTED, ...MONO_TEXT, fontSize: 10 } },
        `${placed.archive.zipName} · ${formatBytes(placed.archive.zipBytes)}`),
    ),
  )


  return createElement(
    'div',
    { style: { position: 'relative', display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0 }, 'data-hardware-order': true },
    header,
    ...(message === undefined ? [] : [createElement('p', {
      key: 'message', role: 'status', style: { ...MUTED, color: C.warn, borderLeft: `2px solid ${C.warn}`, paddingLeft: 8 },
    }, message)]),
    createElement(
      'div',
      { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 10 } },
      pcbCard,
      smtCard,
    ),
    createElement(
      'div',
      { style: { ...SPREAD, ...cardStyle({ flexDirection: 'row', alignItems: 'center' }) } },
      createElement('span', { style: { fontSize: 11, color: C.text2 } }, COPY.order.batch),
      createElement(
        'select',
        {
          style: { ...SELECT, width: 'auto' }, value: quantity,
          'data-hardware-order-quantity': true,
          onChange: (event: { currentTarget: HTMLSelectElement }) => { setQuantity(Number(event.currentTarget.value)) },
        },
        ...choices.map(count => createElement('option', { key: count, value: count }, COPY.order.batchUnits(count))),
      ),
      createElement('span', { style: { ...MUTED, ...MONO_TEXT, fontSize: 10 } }, COPY.order.quoteBasis(quantity)),
    ),
    packageCard,
    resultCard,
    // One click uploads: say so where the click happens, not in a dialog after it.
    createElement('p', { style: { ...MUTED, fontSize: 10 }, 'data-hardware-order-hint': true }, COPY.order.uploadHint),
    agentHint,
  )
}
