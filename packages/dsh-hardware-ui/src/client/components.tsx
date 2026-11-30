/**
 * Hardware Engineering UI components.
 *
 * Props come from three declared sources and nothing else:
 *   - the slot store seat (`useStore`, `actions`),
 *   - the registrant's inject face (the {@link HardwareController} members,
 *     delivered verbatim — never through a `hooks` compartment),
 *   - the framework standard kit (`sessionId`, `useSessions`, `useTabInfo`).
 *
 * Importing nothing from Node keeps the client bundle loadable by the DSH
 * ModuleLoader; every host read goes through `./transport.ts`.
 */
import {
  createElement, useEffect, useMemo,
  type ChangeEvent, type CSSProperties, type ReactNode,
} from 'react'
import {
  DESTINATIONS, type HardwareActions, type HardwareArtifactInfo, type HardwareController,
  type HardwareDestination, type HardwareState, type ViewerNavigationParams,
} from './model.js'
import { OrderPanel } from './order.js'
import { ToolchainCard, useToolchain } from './toolchain-view.js'
import type { ToolchainController } from './toolchain.js'
import { COPY, issueText } from './copy.js'
import { messageOf } from './transport.js'
import { cardStyle, C, INPUT, MUTED, pillStyle } from './theme.js'

type UseStore = <S>(selector: (state: HardwareState) => S) => S

/** Tab information the `sidebar.right.pane.tab` seat supplies as `useTabInfo`. */
export interface TabInfo {
  readonly tab: {
    readonly id: string
    readonly navigation: {
      readonly params?: Readonly<Record<string, unknown>>
      readonly revision?: number
    }
    readonly signal?: AbortSignal
    readonly visible?: boolean
  }
}

export interface SlotProps {
  readonly useStore: UseStore
  readonly actions: HardwareActions
  /** Slot-delivered hook; absent only in non-DSH test harnesses. */
  readonly useTabInfo?: () => TabInfo
  readonly sessionId?: string
  readonly useSessions?: (selector: (state: {
    readonly ids: readonly string[]
    readonly byId: Readonly<Record<string, { readonly cwd?: string }>>
  }) => string | undefined) => string | undefined
  readonly t?: (key: string) => string
}

/** Full component props: slot props plus the controller's verbatim members. */
export type HardwareProps = SlotProps & HardwareController & {
  /**
   * The shared toolchain controller (§10.5).
   *
   * Delivered to every seat rather than created per surface: the wizard step,
   * the Settings section, the notice overlay and the sidebar dot all read this
   * one object, so none of them can hold a second, divergent idea of "configured".
   */
  readonly toolchain: ToolchainController
}

const EMPTY_TAB: TabInfo = { tab: { id: '', navigation: {} } }
const useEmptyTab = (): TabInfo => EMPTY_TAB

const PANEL_ROOT: CSSProperties = {
  display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, minWidth: 0,
  boxSizing: 'border-box', background: C.base, color: C.text,
}
/**
 * The strip above the order page, rendered only when it has something to say.
 *
 * With the four preview destinations gone this page is the order form and
 * nothing else, so there is no navigator here: what survives is the choice the
 * form cannot make for the user — which project, and which of its boards, is
 * being ordered. When the workspace has exactly one of each, this row does not
 * exist and the order page is the whole tab.
 */
const CHROME: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', minWidth: 0,
  padding: '6px 10px', background: C.panel, borderBottom: `1px solid ${C.border}`,
  flex: '0 0 auto', fontSize: 10.5,
}
/**
 * The order page's own column.
 *
 * It scrolls rather than the page: the order form grows with the package
 * listing, and a panel that cannot scroll hides its own action buttons.
 */
const BODY: CSSProperties = {
  flex: '1 1 0', minHeight: 0, overflowY: 'auto', overflowX: 'hidden',
  display: 'flex', flexDirection: 'column', padding: 10, gap: 8,
}

function option(value: string, label: string): ReactNode {
  return createElement('option', { key: value, value }, label)
}

function basename(path: string): string {
  const parts = path.split(/[\\/]/u)
  return parts[parts.length - 1] ?? path
}

/** Read the viewer navigation params carried by one `openTab` call. */
export function navigationParams(info: TabInfo | undefined): ViewerNavigationParams | undefined {
  const params = info?.tab.navigation.params
  if (params === undefined || typeof params.destination !== 'string') return undefined
  if (!(DESTINATIONS as readonly string[]).includes(params.destination)) return undefined
  return params as unknown as ViewerNavigationParams
}

/** The artifact a destination previews, with its canonical identity. */
export function selectedArtifact(state: HardwareState, destination: HardwareDestination): HardwareArtifactInfo | undefined {
  const project = state.discovery?.selected
  const schematic: HardwareArtifactInfo | undefined = state.schematicPath === undefined
    ? project?.schematic
    : { id: `schematic:${state.schematicPath}`, kind: 'schematic', path: state.schematicPath, title: basename(state.schematicPath) }
  const board: HardwareArtifactInfo | undefined = state.pcbPath === undefined
    ? project?.boards?.find(candidate => candidate.path === project?.defaultBoard) ?? project?.boards?.[0]
    : { id: `pcb:${state.pcbPath}`, kind: 'pcb', path: state.pcbPath, title: basename(state.pcbPath) }
  if (destination === 'schematic' || destination === 'bom') return schematic
  return board
}

/** What an empty viewer says: what is missing, why, and how to get it. */
export interface MissingView {
  /** The destination-shaped absence, in the user's words. */
  readonly title: string
  readonly reason: string
  /** How the artifact can exist. Absent when the fix is a control already on screen. */
  readonly guidance?: string
}

/**
 * Resolve the placeholder for one destination, or `undefined` while there is
 * nothing to say (no discovery yet, or an artifact to render).
 *
 * The guidance points at the agent: this product's hardware is authored in the
 * conversation, so "暂无原理图" alone leaves the user with no next step.
 */
export function missingState(state: HardwareState, destination: HardwareDestination): MissingView | undefined {
  const discovery = state.discovery
  if (discovery === undefined) return undefined
  const title = COPY.placeholder.title[destination]
  if (discovery.issue?.code === 'selection-required' && (discovery.projects?.length ?? 0) > 1) {
    // The project select sits directly above this card; a second instruction
    // would point at a choice the user can already see.
    return { title, reason: COPY.discovery.selectionRequiredCount(discovery.projects?.length ?? 0) }
  }
  if (discovery.selected === undefined) {
    return { title, reason: COPY.discovery.noProjectSelected, guidance: COPY.placeholder.noProject }
  }
  if (destination === 'schematic' || destination === 'bom') {
    if (discovery.selected.schematic === undefined) {
      return { title, reason: COPY.discovery.noSchematic, guidance: COPY.placeholder.guide[destination] }
    }
  }
  if (destination === 'pcb' || destination === '3d') {
    if ((discovery.selected.boards?.length ?? 0) === 0) {
      return { title, reason: COPY.discovery.noBoard, guidance: COPY.placeholder.guide[destination] }
    }
  }
  if (destination === 'order') {
    if ((discovery.selected.boards?.length ?? 0) === 0) {
      return { title, reason: COPY.discovery.noBoardToOrder, guidance: COPY.placeholder.guide.order }
    }
  }
  return undefined
}

/**
 * Right-panel body: the order page.
 *
 * The four preview destinations this panel used to carry are gone. A schematic,
 * a board and a 3D model are DSH documents now — `./document` registers them
 * with the host's own preview registry, so they open in document tabs at their
 * full size. A second preview inside this panel would be a slower copy of the
 * same drawing. What is left is the one thing that is not a document: placing
 * the order. So the tab *is* that page.
 *
 * `activeDestination` still carries the navigation contract (`orderProject`
 * opens this tab with `destination: 'order'`), and the tab's own title is the
 * page's title — the panel adds no header of its own.
 */
export function HardwareViewerBody(props: HardwareProps): ReactNode {
  const {
    useStore, actions, useTabInfo, sessionId, useSessions, discover, installations,
  } = props
  const info = (useTabInfo ?? useEmptyTab)()
  const navigation = info.tab.navigation
  const params = useMemo(() => navigationParams(info), [navigation.params, navigation.revision])
  const navRevision = navigation.revision ?? 0

  const discovery = useStore(state => state.discovery)
  const projectPath = useStore(state => state.projectPath)
  const schematicPath = useStore(state => state.schematicPath)
  const pcbPath = useStore(state => state.pcbPath)
  const noticeText = useStore(state => state.notice)
  const installed = useStore(state => state.installations)
  /** The board being ordered: this page's only subject. */
  const artifact = useStore(state => selectedArtifact(state, 'order'))
  const missing = useStore(state => missingState(state, 'order'))
  const workspaceRoot = useStore(state => state.workspaceRoot)
  /** Operation the Place Order view picked, if this navigation came from it. */
  const orderKind = params?.orderKind
  const cwd = useSessions?.(state => {
    if (sessionId === undefined) return undefined
    return state.byId[sessionId]?.cwd
  })

  // Adopt the navigation, then refresh discovery without clobbering it.
  useEffect(() => {
    if (params !== undefined) actions.applyNavigation(params)
  }, [navRevision, params, actions])

  useEffect(() => {
    let live = true
    discover(cwd, params?.projectPath, sessionId)
      .then((result) => { if (live) actions.setDiscovery(result, params?.path !== undefined) })
      .catch((error: unknown) => { if (live) actions.setNotice(COPY.viewer.discoveryFailed(messageOf(error))) })
    return () => { live = false }
  }, [cwd, sessionId, params?.projectPath, actions, discover])

  useEffect(() => {
    let live = true
    installations()
      .then((result) => { if (live) actions.setInstallations(result) })
      .catch((error: unknown) => { if (live) actions.setNotice(COPY.viewer.installationFailed(messageOf(error))) })
    return () => { live = false }
  }, [actions, installations])

  const selectedProject = discovery?.selected
  const kicadConfigured = installed?.kicad?.configured ?? false

  // Only the choices the form cannot make for the user: a second project, a
  // second board. Everything else the order page already states itself.
  const selectors: ReactNode[] = []
  const selectStyle: CSSProperties = { ...INPUT, width: 'auto', maxWidth: 220, fontSize: 10.5 }
  if ((discovery?.projects?.length ?? 0) > 1 || discovery?.issue?.code === 'selection-required') {
    selectors.push(createElement(
      'select',
      {
        key: 'project', style: selectStyle, value: projectPath ?? '', 'aria-label': COPY.viewer.projectField,
        onChange: (event: ChangeEvent<HTMLSelectElement>) => {
          const path = event.currentTarget.value
          actions.selectProject(path)
          discover(cwd, path, sessionId)
            .then(result => actions.setDiscovery(result))
            .catch((error: unknown) => actions.setNotice(messageOf(error)))
        },
      },
      option('', COPY.viewer.selectProject),
      ...(discovery?.projects ?? []).map(project => option(project.path, project.name)),
    ))
  }
  if (selectedProject !== undefined && (selectedProject.boards?.length ?? 0) > 1) {
    selectors.push(createElement(
      'select',
      {
        key: 'board', style: selectStyle, value: pcbPath ?? artifact?.path ?? '', 'aria-label': COPY.viewer.boardField,
        onChange: (event: ChangeEvent<HTMLSelectElement>) => {
          // Selecting a board re-derives this page's subject; the order form
          // repackages from the new path without a second navigation.
          actions.selectArtifact(event.currentTarget.value, 'pcb')
        },
      },
      ...(selectedProject.boards ?? []).map(board => option(board.path, board.title || board.path)),
    ))
  }

  const chromeNodes: ReactNode[] = [
    ...selectors,
    ...(noticeText === undefined
      ? []
      : [createElement('span', { key: 'notice', role: 'status', style: { ...MUTED, color: C.warn } }, noticeText)]),
    ...(discovery?.issue === undefined || discovery.issue.code === 'selection-required'
      ? []
      : [createElement('span', { key: 'issue', role: 'status', style: MUTED },
          issueText(discovery.issue, {
            ...(discovery.cwd === undefined ? {} : { cwd: discovery.cwd }),
            ...(discovery.projects === undefined ? {} : { count: discovery.projects.length }),
          }))]),
  ]

  const placeholder = createElement('div', {
    key: 'missing',
    style: cardStyle({ alignItems: 'center', justifyContent: 'center', flex: '1 1 0', gap: 6, padding: 20 }),
    'data-hardware-state': 'missing',
  },
  createElement('span', { style: pillStyle('warn') }, missing?.title ?? COPY.placeholder.title.order),
  createElement('p', {
    role: 'status',
    style: { ...MUTED, fontSize: 11.5, textAlign: 'center', maxWidth: 320 },
  }, missing?.reason ?? ''),
  ...(missing?.guidance === undefined
    ? []
    : [createElement('p', {
        key: 'guidance',
        'data-hardware-guidance': true,
        style: { ...MUTED, color: C.text2, fontSize: 10.5, lineHeight: 1.6, textAlign: 'center', maxWidth: 360 },
      }, missing.guidance)]))

  /**
   * Keyed by board path, not by navigation revision: an order that was just
   * placed stays on screen when the same board is navigated to again, and a
   * different board starts with a clean form.
   *
   * The auto-place focus travels with the board it was asked for. Choosing
   * another board in the select must not place an order nobody clicked: the
   * navigation still says "place PCBA for board X" while the page now shows Y.
   */
  const focus = orderKind !== undefined && (params?.path === undefined || params.path === artifact?.path)
    ? orderKind
    : undefined
  const order = artifact === undefined ? null : createElement(OrderPanel, {
    key: `order:${artifact.path}`,
    boardPath: artifact.path,
    boardTitle: artifact.title || artifact.path,
    ...(schematicPath === undefined ? {} : { schematicPath }),
    ...(workspaceRoot === undefined ? {} : { workspaceRoot }),
    ...(sessionId === undefined ? {} : { session: sessionId }),
    configured: kicadConfigured,
    ...(focus === undefined ? {} : { focus }),
  })

  return createElement(
    'div',
    { style: PANEL_ROOT, 'data-hardware-view': 'order' },
    chromeNodes.length === 0 ? null : createElement('div', { style: CHROME }, ...chromeNodes),
    createElement(
      'div',
      { style: BODY },
      missing === undefined ? order : placeholder,
    ),
  )
}

/** Settings section: the two toolchain cards, read from the shared controller. */
export function HardwareSettingsSection(props: HardwareProps): ReactNode {
  const { toolchain } = props
  const snapshot = useToolchain(toolchain)
  useEffect(() => { toolchain.start() }, [toolchain])
  return createElement(
    'div',
    { style: { display: 'flex', flexDirection: 'column', gap: 14 }, 'data-hardware-settings': true },
    createElement(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: 3 } },
      createElement('h3', { style: { margin: 0, fontSize: 14, fontWeight: 600, color: C.text } }, COPY.settings.title),
      createElement('p', { style: { ...MUTED, margin: 0, lineHeight: 1.6 } }, COPY.settings.lead),
    ),
    createElement(ToolchainCard, { tool: 'kicad', controller: toolchain, snapshot, variant: 'settings' }),
    createElement(ToolchainCard, { tool: 'solidcraft', controller: toolchain, snapshot, variant: 'settings' }),
    ...(snapshot.error === undefined ? [] : [
      createElement('p', { key: 'error', role: 'status', style: { ...MUTED, color: C.accent } }, snapshot.error),
    ]),
  )
}
