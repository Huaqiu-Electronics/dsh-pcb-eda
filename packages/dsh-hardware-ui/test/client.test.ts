import { describe, expect, it, vi } from 'vitest'
import descriptor from '@deepseek-ai/dsh-api-workspace-files/remote'
import type { WorkspaceReadWire } from '@huaqiu/dsh-plugin-utils/workspace-files'
import type { CompanionReader } from '../src/client/document/model/types.js'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// The renderer and Three.js are browser-only (canvas/WebGL/`window`). These
// tests exercise registration and state logic, so the canvas layer is stubbed
// rather than loaded in Node.
vi.mock('@huaqiu/ecad-renderer', () => ({
  renderSchematic: async () => ({ canvas: {}, viewer: {}, dispose: () => {} }),
  renderPcb: async () => ({ canvas: {}, viewer: {}, dispose: () => {} }),
}))
vi.mock('three', () => {
  class Stub {
    domElement = { style: {}, addEventListener() {}, removeEventListener() {} }
    setFromObject() { return this }
    getCenter() { return { x: 0, y: 0, z: 0 } }
    getSize() { return { x: 1, y: 1, z: 1 } }
    add() {}
    clear() {}
    lookAt() {}
    updateProjectionMatrix() {}
    dispose() {}
    setPixelRatio() {}
    setSize() {}
    render() {}
  }
  return {
    AmbientLight: Stub, DirectionalLight: Stub, Color: Stub, Scene: Stub,
    Box3: Stub, LoadingManager: Stub, PerspectiveCamera: Stub, Vector3: Stub, WebGLRenderer: Stub,
  }
})
vi.mock('three/addons/loaders/GLTFLoader.js', () => ({ GLTFLoader: class { async loadAsync() { return { scene: { traverse() {} }, scenes: [] } } } }))
vi.mock('three/addons/loaders/VRMLLoader.js', () => ({ VRMLLoader: class {} }))

import { apply, DFM_CHECK_ACTION_ID, HARDWARE_SETTINGS_ID, HARDWARE_TAB_ID, HARDWARE_TAB_KIND, KICAD_ACTION_ID, PLACE_ORDER_TAB_ID, PLACE_ORDER_TAB_KIND, SOLIDCRAFT_ACTION_ID, kindForPath } from '../src/client/index.js'
import { HardwareSettingsIcon } from '../src/client/settings-icons.js'
import { DFM_CHECK_TAB_KIND } from '../src/client/document/contract.js'
import { openOrderPage } from '../src/client/order-page.js'
import { missingState, selectedArtifact } from '../src/client/components.js'
import { DESTINATIONS, DESTINATION_LABELS, applicationFor } from '../src/client/model.js'
import { createHardwareStore } from '../src/client/store.js'
import { COPY } from '../src/client/copy.js'
import { onboardingPhase, saveReady } from '../src/client/wizard.js'
import type { ToolchainStatus } from '../src/client/toolchain.js'

interface Registration {
  readonly name: string
  readonly key?: string
  readonly id?: string
  readonly order?: number
  readonly store?: unknown
  readonly inject?: (...args: unknown[]) => Record<string, unknown>
  readonly component?: unknown
}

function fakeContext(): {
  registrations: Registration[]
  tabTypes: unknown[]
  opens: { kind: string; options?: { params?: Record<string, unknown>; revealIfOpened?: boolean; replaceTab?: string } }[]
  closes: string[]
  setInventory: (next: { sessionId: string; tabId: string; kind: string }[]) => void
  context: Parameters<typeof apply>[0]
} {
  const registrations: Registration[] = []
  const tabTypes: unknown[] = []
  const opens: { kind: string; options?: { params?: Record<string, unknown>; revealIfOpened?: boolean; replaceTab?: string } }[] = []
  const closes: string[] = []
  let inventory: { sessionId: string; tabId: string; kind: string }[] = []
  const context = {
    slots: {
      inject: (_key: string, callback: () => () => void) => callback(),
      register: (spec: Registration, component?: unknown) => {
        registrations.push({ ...spec, component })
        return () => {}
      },
    },
    sidebarRightTabs: {
      register: (definition: unknown) => {
        tabTypes.push(definition)
        return () => {}
      },
    },
    sidebarRight: {
      // Same option shape the real service takes, so the recorded calls read
      // like the panel's own behaviour.
      mounted: { getSnapshot: () => 'sess-1' },
      openTabs: { getSnapshot: () => inventory },
      openTab: (kind: string, options?: { params?: Record<string, unknown>; revealIfOpened?: boolean; replaceTab?: string }) => {
        opens.push({ kind, options })
        const replaceTab = options?.replaceTab
        const existing = inventory.find(tab => tab.sessionId === 'sess-1'
          && (replaceTab !== undefined ? tab.tabId === replaceTab : tab.kind === kind))
        if (existing === undefined) inventory = [...inventory, { sessionId: 'sess-1', tabId: `tab-${inventory.length + 1}`, kind }]
      },
      close: (tabId: string) => {
        closes.push(tabId)
        inventory = inventory.filter(tab => tab.tabId !== tabId)
      },
    },
    effect: (fn: () => (() => void) | void) => { fn() },
  }
  return { registrations, tabTypes, opens, closes, setInventory: (next: typeof inventory) => { inventory = next }, context }
}

describe('client slot registrations', () => {

  it('declares itself the panel default page so the expand button opens it', () => {
    const { tabTypes, context } = fakeContext()
    apply(context)
    expect(tabTypes).toContainEqual(expect.objectContaining({ kind: HARDWARE_TAB_KIND, default: true }))
    // Exactly one type may claim the default page.
    expect(tabTypes.filter(entry => (entry as { default?: boolean }).default === true)).toHaveLength(1)
  })

  it('never mounts one store handle in two scopes', () => {
    const { registrations, context } = fakeContext()
    apply(context)
    const viewer = registrations.find(entry => entry.name === 'sidebar.right.pane.tab' && entry.key === HARDWARE_TAB_ID)
    const title = registrations.find(entry => entry.name === 'sidebar.right.pane.tab.title' && entry.key === HARDWARE_TAB_ID)
    const settings = registrations.find(entry => entry.name === 'settings.section')
    // The session seat and the root seat must not share an instance.
    expect(viewer?.store).toBeDefined()
    expect(viewer?.store).not.toBe(settings?.store)
    // The body and its chip title are one viewer, so they read one handle — both
    // seats are `session` scope, which is all the "one handle, one scope" rule
    // asks for.
    expect(title?.store).toBe(viewer?.store)
  })

  it('gives Hardware Engineering its own settings navigation icon', () => {
    const { registrations, context } = fakeContext()
    apply(context)
    const icons = registrations.filter(entry => entry.name === 'settings.section.icon')
    // Icons are keyed by section id; only this plugin's own section is claimed.
    expect(icons.map(entry => entry.id)).toEqual([HARDWARE_SETTINGS_ID])
    expect(icons.map(entry => entry.component)).toEqual([HardwareSettingsIcon])
    const hardware = renderToStaticMarkup(createElement(HardwareSettingsIcon, { size: 16, active: true }))
    expect(hardware).toContain('viewBox="0 0 13 13"')
    expect(hardware).toContain('width="16"')
    expect(hardware).toContain('fill="currentColor"')
    expect(hardware).toContain('fill-rule="evenodd"')
  })

  it('registers both document hand-offs and the DFM check on one seat', () => {
    const { registrations, context } = fakeContext()
    apply(context)
    const actions = registrations.filter(entry => entry.name === 'sidebar.right.tab.document.actions')
    // Two hand-off registrations, not two dialects: same seat, same component,
    // distinct ids and orders — and each face speaks for exactly one application
    // (§4). The DFM check joins the same seat ahead of `Open in KiCad`.
    expect(actions).toHaveLength(3)
    expect(actions.map(entry => entry.id)).toEqual([KICAD_ACTION_ID, SOLIDCRAFT_ACTION_ID, DFM_CHECK_ACTION_ID])
    // SolidCraft leads: a negative order puts it ahead of DSH's own "open with
    // the system default application" control (order 0), so the configured
    // toolchain — never the Windows association — decides the primary option for
    // a `.step` / `.stl` document.
    expect(actions.map(entry => entry.order)).toEqual([90, -10, 85])
    expect(actions[1]?.order).toBeLessThan(0)
    const faces = actions.slice(0, 2).map(entry => entry.inject?.() ?? {})
    expect(faces.map(face => face.application)).toEqual(['kicad', 'solidcraft'])
    expect(Object.keys(faces[0] ?? {}).sort()).toEqual(Object.keys(faces[1] ?? {}).sort())
    for (const face of faces) {
      // No cached installation and no shell string: the launch goes through the
      // Host route, and the report is re-read whenever it says so.
      expect(face.open).toBeTypeOf('function')
      expect(face.installations).toBeTypeOf('function')
      expect(face.subscribe).toBeTypeOf('function')
      expect(face.notify).toBeTypeOf('function')
    }
  })

  it('navigates one DFM check tab with the exported dataset and closes legacy duplicates', () => {
    const { registrations, opens, closes, setInventory, context } = fakeContext()
    setInventory([
      { sessionId: 'sess-1', tabId: 'legacy-1', kind: DFM_CHECK_TAB_KIND },
      { sessionId: 'sess-1', tabId: 'legacy-2', kind: DFM_CHECK_TAB_KIND },
      { sessionId: 'sess-2', tabId: 'other', kind: DFM_CHECK_TAB_KIND },
    ])
    apply(context)
    const face = registrations.find(entry => entry.id === DFM_CHECK_ACTION_ID)?.inject?.() as Record<string, unknown>
    expect(face.exportGerber).toBeTypeOf('function')
    expect(face.canDfm).toBeTypeOf('function')
    expect(face.releaseGerber).toBeTypeOf('function')
    const openDfmTab = face.openDfmTab as (path: string, dataset: { datasetId: string; directory: string }) => void
    openDfmTab('C:/ws/main.kicad_pcb', { datasetId: 'dfm-1', directory: 'C:/cache/dfm/dfm-1' })
    expect(closes).toEqual(['legacy-2'])
    expect(opens).toHaveLength(1)
    expect(opens[0]?.kind).toBe(DFM_CHECK_TAB_KIND)
    expect(opens[0]?.options?.replaceTab).toBe('legacy-1')
    expect(opens[0]?.options?.params).toMatchObject({
      path: 'C:/ws/main.kicad_pcb',
      source: 'kicad',
      datasetId: 'dfm-1',
      gerberDirectory: 'C:/cache/dfm/dfm-1',
      navigationRevision: 1,
    })
    // A second click keeps the same tab and updates its dataset.
    openDfmTab('C:/ws/main.kicad_pcb', { datasetId: 'dfm-2', directory: 'C:/cache/dfm/dfm-2' })
    expect(opens).toHaveLength(2)
    expect(opens[1]?.options?.replaceTab).toBe('legacy-1')
    expect(opens[1]?.options?.params).toMatchObject({ datasetId: 'dfm-2', navigationRevision: 2 })
  })

  it('delivers the controller verbatim instead of a hooks compartment', () => {
    const { registrations, context } = fakeContext()
    apply(context)
    // The watcher injects nothing; the product seats carry the controller. The
    // chip title reads the store alone and asks the controller for nothing.
    for (const registration of registrations.filter(entry => entry.inject !== undefined && entry.store !== undefined)) {
      const face = registration.inject?.()
      expect(face).toBeDefined()
      // A `hooks` member would be rebound into `use<Name>` selector hooks and
      // the component would never see its functions.
      expect(Object.keys(face ?? {})).not.toContain('hooks')
      expect(face?.openDestination).toBeTypeOf('function')
      expect(face?.discover).toBeTypeOf('function')
    }
  })
})

describe('four destinations', () => {
  it('exposes exactly the persistent product destinations', () => {
    expect(DESTINATIONS).toEqual(['schematic', 'pcb', '3d', 'order'])
    expect(Object.keys(DESTINATION_LABELS)).toEqual([...DESTINATIONS])
  })

  it('maps every preview destination to KiCad and leaves order without a native action', () => {
    expect(applicationFor('schematic')).toBe('kicad')
    expect(applicationFor('pcb')).toBe('kicad')
    expect(applicationFor('3d')).toBe('kicad')
    expect(applicationFor('order')).toBeUndefined()
  })

  it('classifies artifact kinds without inventing a mechanical destination', () => {
    expect(kindForPath('/x/main.kicad_sch')).toBe('schematic')
    expect(kindForPath('/x/main.kicad_pcb')).toBe('pcb')
    expect(kindForPath('/x/main.kicad_pro')).toBe('project')
  })
})

describe('product store', () => {
  it('keeps canonical artifact paths and bumps revision on selection', () => {
    const store = createHardwareStore()
    const first = store.create()
    expect(first.getSnapshot().activeDestination).toBe('schematic')
    first.actions.setActive('pcb')
    first.actions.selectArtifact('/tmp/power.kicad_pcb', 'pcb')
    expect(first.getSnapshot()).toMatchObject({
      activeDestination: 'pcb',
      pcbPath: '/tmp/power.kicad_pcb',
      revision: 2,
    })
    let notified = 0
    const off = first.subscribe(() => { notified += 1 })
    first.actions.setActive('3d')
    off()
    first.actions.setActive('order')
    expect(notified).toBe(1)
  })

  it('resets artifact selections when a project is adopted', () => {
    const store = createHardwareStore()
    const instance = store.create()
    instance.actions.setDiscovery({
      cwd: '/w',
      projects: [{
        path: '/w/a.kicad_pro', name: 'a',
        schematic: { id: 'schematic:/w/a.kicad_sch', kind: 'schematic', path: '/w/a.kicad_sch', title: 'a.kicad_sch' },
        sheets: [],
        boards: [{ id: 'pcb:/w/a.kicad_pcb', kind: 'pcb', path: '/w/a.kicad_pcb', title: 'a.kicad_pcb' }],
        defaultBoard: '/w/a.kicad_pcb',
        selectionRequired: false,
      }],
      selected: {
        path: '/w/a.kicad_pro', name: 'a',
        schematic: { id: 'schematic:/w/a.kicad_sch', kind: 'schematic', path: '/w/a.kicad_sch', title: 'a.kicad_sch' },
        sheets: [],
        boards: [{ id: 'pcb:/w/a.kicad_pcb', kind: 'pcb', path: '/w/a.kicad_pcb', title: 'a.kicad_pcb' }],
        defaultBoard: '/w/a.kicad_pcb',
        selectionRequired: false,
      },
    })
    expect(instance.getSnapshot()).toMatchObject({
      projectPath: '/w/a.kicad_pro',
      schematicPath: '/w/a.kicad_sch',
      pcbPath: '/w/a.kicad_pcb',
    })
  })

  it('adopts a navigation without needing a remount', () => {
    const store = createHardwareStore()
    const instance = store.create()
    instance.actions.applyNavigation({ destination: 'pcb', path: '/w/b.kicad_pcb', navigationRevision: 1 })
    expect(instance.getSnapshot()).toMatchObject({
      activeDestination: 'pcb',
      pcbPath: '/w/b.kicad_pcb',
    })
    const before = instance.getSnapshot().revision
    instance.actions.applyNavigation({ destination: 'pcb', path: '/w/b.kicad_pcb', navigationRevision: 2 })
    expect(instance.getSnapshot().revision).toBeGreaterThan(before)
  })

  it('keeps a navigated artifact when discovery refreshes', () => {
    const store = createHardwareStore()
    const instance = store.create()
    instance.actions.applyNavigation({ destination: 'schematic', path: '/w/child.kicad_sch', navigationRevision: 1 })
    instance.actions.setDiscovery({
      cwd: '/w',
      selected: {
        path: '/w/a.kicad_pro', name: 'a',
        schematic: { id: 'schematic:/w/a.kicad_sch', kind: 'schematic', path: '/w/a.kicad_sch', title: 'a.kicad_sch' },
        sheets: [],
        boards: [{ id: 'pcb:/w/a.kicad_pcb', kind: 'pcb', path: '/w/a.kicad_pcb', title: 'a.kicad_pcb' }],
        defaultBoard: '/w/a.kicad_pcb',
        selectionRequired: false,
      },
    }, true)
    expect(instance.getSnapshot().schematicPath).toBe('/w/child.kicad_sch')
    expect(instance.getSnapshot().projectPath).toBe('/w/a.kicad_pro')
  })

  /**
   * Regression: a preserved selection belongs to one workspace. Keeping it
   * after the workspace moved left the panel reading a path the host no longer
   * authorizes — "artifact is outside the authorized workspace".
   */
  it('drops a preserved selection when the workspace moved', () => {
    const store = createHardwareStore()
    const instance = store.create()
    const project = (root: string) => ({
      path: `${root}/a.kicad_pro`, name: 'a',
      schematic: { id: `schematic:${root}/a.kicad_sch`, kind: 'schematic', path: `${root}/a.kicad_sch`, title: 'a.kicad_sch' },
      sheets: [],
      boards: [{ id: `pcb:${root}/a.kicad_pcb`, kind: 'pcb', path: `${root}/a.kicad_pcb`, title: 'a.kicad_pcb' }],
      defaultBoard: `${root}/a.kicad_pcb`,
      selectionRequired: false,
    })
    instance.actions.setDiscovery({ cwd: '/old', projects: [project('/old')], selected: project('/old') })
    instance.actions.applyNavigation({ destination: 'schematic', path: '/old/child.kicad_sch', navigationRevision: 1 })

    instance.actions.setDiscovery({ cwd: '/new', projects: [project('/new')], selected: project('/new') }, true)
    expect(instance.getSnapshot()).toMatchObject({
      workspaceRoot: '/new',
      projectPath: '/new/a.kicad_pro',
      schematicPath: '/new/a.kicad_sch',
      pcbPath: '/new/a.kicad_pcb',
    })
  })

  it('drops every selection when the new workspace has no project', () => {
    const store = createHardwareStore()
    const instance = store.create()
    instance.actions.applyNavigation({ destination: 'pcb', path: '/old/a.kicad_pcb', navigationRevision: 1 })
    instance.actions.setDiscovery({ cwd: '/old', projects: [] })
    instance.actions.setDiscovery({ cwd: '/new', projects: [] }, true)
    expect(instance.getSnapshot().pcbPath).toBeUndefined()
    expect(instance.getSnapshot().workspaceRoot).toBe('/new')
  })
})

/**
 * Regression: the onboarding step is a full-screen modal, and the panel-mounted
 * wizard it replaced used to mount on pre-hydration facts (`status: 'loading'`,
 * no probe yet) and unmount the moment the real answer arrived. That
 * show-then-hide is the flash on first launch and on every browser refresh.
 *
 * The step also moved from the right panel to `settings.onboarding`, so its
 * gate now reads the Host toolchain status instead of the config form.
 *
 * Revised behaviour (`docs/tasks/more-robust-way.md` §4): availability and
 * onboarding disposition are separate facts, a missing toolchain is guidance
 * rather than a gate, and the only thing that may open this page on its own is
 * the installer's handoff.
 */
describe('first-run onboarding gating', () => {
  const status = (
    kicad: 'configured' | 'unconfigured',
    solidcraft: 'configured' | 'unconfigured',
    request: ToolchainStatus['setupRequest'] = { state: 'none' },
  ): ToolchainStatus => ({
    kicad: { tool: 'kicad', state: kicad, discovery: { tool: 'kicad', state: 'done', candidates: [] } },
    solidcraft: { tool: 'solidcraft', state: solidcraft, discovery: { tool: 'solidcraft', state: 'done', candidates: [] } },
    setupRequest: request,
    manifest: { state: 'ready', schemaVersion: 1, url: 'https://example.test/agent-toolchains.json' },
    target: { platform: 'win32', arch: 'x64', downloadsSupported: true },
    official: { kicad: 'https://www.kicad.org/download/', solidcraft: 'https://example.test/' },
  })
  const firstRun = { hasController: true, status: status('unconfigured', 'unconfigured'), loading: false }

  it('never blocks a first launch on a missing toolchain', () => {
    // All four availability combinations open the workspace: KiCad's own setup
    // guidance is the sidebar dot and Settings, not a modal.
    expect(onboardingPhase(firstRun)).toBe('dismissed')
    expect(onboardingPhase({ ...firstRun, status: status('configured', 'unconfigured') })).toBe('dismissed')
    expect(onboardingPhase({ ...firstRun, status: status('unconfigured', 'configured') })).toBe('dismissed')
  })

  it('opens for the installer handoff, which outranks a dismissed first run', () => {
    const request: ToolchainStatus['setupRequest'] = {
      state: 'pending', components: ['kicad', 'solidcraft'], remaining: ['solidcraft'],
    }
    expect(onboardingPhase({ ...firstRun, setup: 'deferred', status: status('configured', 'unconfigured', request) })).toBe('open')
  })

  it('accepts a handoff whose components are all installed without painting', () => {
    const satisfied: ToolchainStatus['setupRequest'] = {
      state: 'pending', components: ['kicad', 'solidcraft'], remaining: [],
    }
    expect(onboardingPhase({ ...firstRun, status: status('configured', 'configured', satisfied) })).toBe('satisfied')
  })

  it('opens when the user reopens it from the launcher', () => {
    expect(onboardingPhase({ ...firstRun, explicit: true })).toBe('open')
    expect(onboardingPhase({ ...firstRun, explicit: true, setup: 'complete' })).toBe('open')
  })

  it('mounts nothing while the host status is still in flight', () => {
    expect(onboardingPhase({ ...firstRun, status: undefined })).toBe('waiting')
    expect(onboardingPhase({ ...firstRun, loading: true })).toBe('waiting')
    // Even a handoff waits for the availability it is decided against.
    expect(onboardingPhase({
      ...firstRun,
      loading: true,
      status: status('unconfigured', 'unconfigured', { state: 'pending', components: ['kicad'], remaining: ['kicad'] }),
    })).toBe('waiting')
  })

  it('stays shut once the user completed or skipped it', () => {
    expect(onboardingPhase({ ...firstRun, status: undefined, setup: 'complete' })).toBe('waiting')
    expect(onboardingPhase({ ...firstRun, setup: 'complete' })).toBe('dismissed')
    expect(onboardingPhase({ ...firstRun, setup: 'deferred' })).toBe('dismissed')
  })

  it('does not honour the dropped legacy boolean', () => {
    // `onboardingComplete` no longer exists: a profile that only carries it is
    // unanswered, and an unanswered first run is not a reason to interrupt.
    const legacy = { hasController: true, loading: false, status: status('unconfigured', 'unconfigured'), onboardingComplete: true } as unknown as Parameters<typeof onboardingPhase>[0]
    expect(onboardingPhase(legacy)).toBe('dismissed')
  })

  it('completes itself, without a modal, on a machine whose toolchain already validates', () => {
    expect(onboardingPhase({ ...firstRun, status: status('configured', 'configured') })).toBe('configured')
  })

  it('renders nowhere without the shared controller', () => {
    expect(onboardingPhase({ ...firstRun, hasController: false })).toBe('no-controller')
  })
})

/**
 * Regression: a clean launch (`rm -rf ~/.dsh`) was a dead end. The wizard card
 * follows the prototype and has no per-card validate button, while the footer's
 * primary button was gated on "both tools already configured" — so nothing could
 * be configured, because the only button that configures was disabled.
 */
describe('wizard primary button readiness', () => {
  const status = (kicad: 'configured' | 'unconfigured'): ToolchainStatus => ({
    kicad: { tool: 'kicad', state: kicad, discovery: { tool: 'kicad', state: 'done', candidates: [] } },
    solidcraft: { tool: 'solidcraft', state: 'unconfigured', discovery: { tool: 'solidcraft', state: 'done', candidates: [] } },
    setupRequest: { state: 'none' },
    manifest: { state: 'ready', schemaVersion: 1, url: 'https://example.test/agent-toolchains.json' },
    target: { platform: 'win32', arch: 'x64', downloadsSupported: true },
    official: { kicad: 'https://www.kicad.org/download/', solidcraft: 'https://example.test/' },
  })
  const base = {
    loading: false, jobs: {}, checks: {}, confirmed: {}, cancelling: [],
    drafts: { kicad: '', solidcraft: '' }, toasts: [],
  } as const

  it('lights up only for a path the Host has verified', () => {
    // A typed-but-unverified path is not usable: the button stays grey until the
    // check comes back valid (the input's own verdict, not the text's shape).
    expect(saveReady({ ...base, drafts: { kicad: 'C:/KiCad/10.0', solidcraft: '' } })).toBe(false)
    expect(saveReady({ ...base, drafts: { kicad: 'C:/KiCad/10.0', solidcraft: '' }, checks: { kicad: { state: 'pending' } } })).toBe(false)
    expect(saveReady({
      ...base, drafts: { kicad: 'C:/KiCad/10.0', solidcraft: '' }, checks: { kicad: { state: 'valid', version: '10.0.7' } },
    })).toBe(true)
    expect(saveReady({ ...base, drafts: { kicad: '', solidcraft: 'C:/SolidCraft' }, checks: { solidcraft: { state: 'invalid' } } })).toBe(false)
  })

  it('is enabled when a tool is already configured, so the step can simply end', () => {
    expect(saveReady({ ...base, status: status('configured') })).toBe(true)
  })

  it('stays disabled when there is nothing to persist', () => {
    expect(saveReady(base)).toBe(false)
    expect(saveReady({ ...base, status: status('unconfigured') })).toBe(false)
  })

  it('stays disabled while a write is in flight', () => {
    expect(saveReady({ ...base, saving: 'kicad', checks: { kicad: { state: 'valid' } } })).toBe(false)
  })

  it('stays disabled while either toolchain is downloading or extracting', () => {
    for (const phase of ['download', 'verify', 'extract', 'promote'] as const) {
      expect(saveReady({
        ...base, status: status('configured'),
        jobs: { kicad: { id: 'j1', tool: 'kicad', version: '10.0.7', phase, received: 1, total: 2, message: '', startedAt: 1 } },
      })).toBe(false)
    }
    // A finished run no longer holds the step back.
    expect(saveReady({
      ...base, checks: { kicad: { state: 'valid' } },
      jobs: { kicad: { id: 'j1', tool: 'kicad', version: '10.0.7', phase: 'done', received: 1, total: 1, message: '', startedAt: 1 } },
    })).toBe(true)
  })
})

describe('artifact resolution per destination', () => {
  const state = {
    activeDestination: 'schematic' as const,
    schematicPath: '/w/main.kicad_sch',
    pcbPath: '/w/main.kicad_pcb',
    revision: 1,
  }

  it('resolves 3D and PCB from the board', () => {
    expect(selectedArtifact(state, '3d')?.path).toBe('/w/main.kicad_pcb')
    expect(selectedArtifact(state, 'pcb')?.path).toBe('/w/main.kicad_pcb')
    expect(selectedArtifact(state, 'schematic')?.path).toBe('/w/main.kicad_sch')
  })

  it('resolves nothing when no artifact is selected', () => {
    const empty = { activeDestination: 'schematic' as const, revision: 0 }
    expect(selectedArtifact(empty, 'pcb')).toBeUndefined()
  })
})

/**
 * Empty viewers must not stop at "not available": hardware is authored in the
 * conversation, so every placeholder ends with the way to get the artifact.
 */
describe('empty viewer placeholders', () => {
  const project = {
    path: '/w/a.kicad_pro', name: 'a',
    schematic: { id: 'schematic:/w/a.kicad_sch', kind: 'schematic', path: '/w/a.kicad_sch', title: 'a.kicad_sch' },
    sheets: [],
    boards: [{ id: 'pcb:/w/a.kicad_pcb', kind: 'pcb', path: '/w/a.kicad_pcb', title: 'a.kicad_pcb' }],
    defaultBoard: '/w/a.kicad_pcb',
    selectionRequired: false,
  }

  it('says nothing before discovery has answered', () => {
    expect(missingState({ activeDestination: 'schematic', revision: 0 }, 'schematic')).toBeUndefined()
  })

  it('points at the agent when the workspace has no project', () => {
    const view = missingState({ activeDestination: 'schematic', revision: 1, discovery: { cwd: '/w', projects: [] } }, 'schematic')
    expect(view?.title).toBe(COPY.placeholder.title.schematic)
    expect(view?.guidance).toBe(COPY.placeholder.noProject)
  })

  it('gives each destination its own title and guide', () => {
    const board = { ...project, schematic: undefined, boards: [] }
    const state = { activeDestination: 'schematic' as const, revision: 1, discovery: { cwd: '/w', projects: [board], selected: board } }
    for (const destination of DESTINATIONS) {
      const view = missingState(state, destination)
      expect(view?.title, destination).toBe(COPY.placeholder.title[destination])
      expect(view?.guidance, destination).toBe(COPY.placeholder.guide[destination])
    }
  })

  it('leaves the instruction off a workspace choice the user can see', () => {
    const other = { ...project, path: '/w/b.kicad_pro', name: 'b' }
    const view = missingState(
      {
        activeDestination: 'pcb', revision: 1,
        discovery: {
          cwd: '/w', projects: [project, other],
          issue: { code: 'selection-required', message: '2 projects found; select one explicitly' },
        },
      },
      'pcb',
    )
    expect(view?.reason).toBe(COPY.discovery.selectionRequiredCount(2))
    expect(view?.guidance).toBeUndefined()
  })

  it('renders the artifact instead of a placeholder once it exists', () => {
    expect(missingState(
      { activeDestination: 'pcb', revision: 1, discovery: { cwd: '/w', projects: [project], selected: project } },
      'pcb',
    )).toBeUndefined()
  })
})

describe('order page tab', () => {
  it('opens a placed order in its own tab kind, passing the current signed URL', async () => {
    const opened: { kind: string; params?: Readonly<Record<string, unknown>> }[] = []
    const { context } = fakeContext()
    apply({
      ...context,
      sidebarRight: {
        openTab: (kind, options) => { opened.push({ kind, ...(options?.params === undefined ? {} : { params: options.params }) }) },
      },
    })
    const url = 'https://www.hqpcb.com/mycenter/orders/pcb/quote?id=7'
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ url: url + '&token=current' }))
    await openOrderPage(url)
    fetch.mockRestore()
    expect(opened).toEqual([
      { kind: 'browser', params: { url: url + '&token=current' } },
    ])
  })
})

describe('Cordis service access', () => {
  // Cordis contexts throw on any property that was not declared, which is how a
  // direct `ctx.remote` read took the whole plugin down at load time:
  // "cannot get property \"remote\" without inject". This proxy reproduces that
  // rule so the regression is caught here instead of in the product panel.
  const INTRINSIC = ['effect', 'inject', 'get', 'then']

  function strictContext(services: Record<string, unknown>): {
    specs: Record<string, unknown>[]
    definitions: { id: string; extensions?: readonly string[] }[]
    ctx: Parameters<typeof apply>[0]
  } {
    const specs: Record<string, unknown>[] = []
    const definitions: { id: string; extensions?: readonly string[] }[] = []
    const resolve = (name: string): unknown => {
      if (name === 'slots') {
        return {
          inject: (_key: string, callback: () => () => void) => callback(),
          register: (spec: Record<string, unknown>) => {
            specs.push(spec)
            return () => {}
          },
        }
      }
      if (name === 'documentPreviews') {
        return {
          register: (definition: { id: string }) => {
            definitions.push(definition)
            return () => {}
          },
        }
      }
      return name.split(/[:.]/).reduce<unknown>(
        (value, part) => (value as Record<string, unknown> | undefined)?.[part],
        services,
      )
    }
    const make = (allowed: Set<string>): unknown => new Proxy({} as Record<string, unknown>, {
      get(_target, key) {
        const name = String(key)
        if (!allowed.has(name)) throw new Error(`cannot get property "${name}" without inject`)
        if (name === 'effect') return (fn: () => unknown) => { void fn() }
        if (name === 'inject') {
          return (deps: readonly string[], callback: (scope: unknown) => void) => {
            if (!deps.every(dep => resolve(dep) !== undefined)) return
            callback(make(new Set([...allowed, ...deps])))
          }
        }
        return resolve(name)
      },
    })
    // The plugin's own declared dependencies, available for the whole lifecycle.
    return {
      specs, definitions,
      ctx: make(new Set([...INTRINSIC, 'slots', 'locale', 'sidebarRightTabs', 'configForms'])) as Parameters<typeof apply>[0],
    }
  }

  it('installs every renderer without reading an undeclared service', () => {
    const fake = strictContext({})
    // The old code read `ctx.remote` here and threw before any registration ran.
    expect(() => apply(fake.ctx as never)).not.toThrow()
    expect(fake.definitions.map(definition => definition.id)).toEqual([
      // A symbol library and a footprint library are documents too, and each is
      // its own parser input rather than another schematic or board.
      '@huaqiu/dsh-hardware-ui/document/symbol',
      '@huaqiu/dsh-hardware-ui/document/footprint',
      '@huaqiu/dsh-hardware-ui/document/step',
      // The mesh formats are their own body, so STEP's OCCT reader stays exactly
      // as it was (§3.2) while STL/3MF/OBJ/glTF/PLY/AMF share one scene (§3.3).
      '@huaqiu/dsh-hardware-ui/document/model',
    ])
  })

  it('reads OBJ and glTF companions at the registered document boundary using the real RC.2 codec', async () => {
    const method = descriptor.methods['workspaceFiles/readBytes']
    const bytes = new Uint8Array([1, 2, 3])
    const readBytes = vi.fn<WorkspaceReadWire['readBytes']>(async (session, location, options) => {
      expect(() => method.input({ strict: true }).create().parse({ workspaceFileScopeId: session, location, options })).not.toThrow()
      return { ok: true, value: { absolutePath: location.path, version: 'v', offset: 0, data: bytes, eof: true } }
    })
    const sessions = { binding: (id: string) => id === 's1' ? { session: {
      executionWorkingDirectory: () => '/active-but-not-document',
      projections: { faceOf: () => ({ getSnapshot: () => ({ id: 'other-host', cwd: '/active-but-not-document' }) }) },
    } } : undefined }
    const fake = strictContext({ remote: { workspaceFiles: { readBytes } }, sessions })
    expect(() => apply(fake.ctx as never)).not.toThrow()
    const spec = fake.specs.find(spec => spec.key === '@huaqiu/dsh-hardware-ui/document/model') as {
      inject: (sessionId: string) => { readCompanionFor: (address: string) => CompanionReader | undefined }
    }
    const injected = spec.inject('s1')
    const signal = new AbortController().signal
    const readObj = injected.readCompanionFor('dsh-resource://file/session/s1/C:/Project/part.obj')!
    expect(await readObj('C:/Project/materials/part.mtl', signal)).toEqual(bytes)
    expect(await readObj('C:/Project/materials/steel.png', signal)).toEqual(bytes)
    expect(readBytes).toHaveBeenNthCalledWith(1, 's1', { path: 'C:/Project/materials/part.mtl' }, {}, signal)
    expect(readBytes).toHaveBeenNthCalledWith(2, 's1', { path: 'C:/Project/materials/steel.png' }, {}, signal)
    const readGltf = injected.readCompanionFor('dsh-resource://file/session/s1//models/part.gltf?host=render-host')!
    expect(await readGltf('/models/triangle.bin', signal)).toEqual(bytes)
    expect(readBytes).toHaveBeenNthCalledWith(3, 's1', { path: '/models/triangle.bin', hostId: 'render-host' }, {}, signal)
    expect(await readGltf('triangle.bin', signal)).toBeUndefined()
    expect(injected.readCompanionFor('dsh-resource://file/session/s2/models/part.gltf')).toBeUndefined()
    expect(readBytes).toHaveBeenCalledTimes(3)
  })

  it('leaves schematic and PCB to the project-aware body in the workbench', () => {
    // Those two need a project, not a file, and a second registration for the
    // same suffix would make the winner depend on bundle row order. The pattern
    // still has to exist somewhere, so the absence is asserted here.
    const fake = strictContext({})
    apply(fake.ctx as never)
    const extensions = fake.definitions.flatMap(definition => definition.extensions ?? [])
    expect(extensions).not.toContain('kicad_sch')
    expect(extensions).not.toContain('kicad_pcb')
  })
})
