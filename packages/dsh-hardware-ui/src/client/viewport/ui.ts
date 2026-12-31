import type { ShadingMode } from './shading.js'
import { SHADING_MODES } from './shading.js'
import type { SectionAxis } from './section.js'
import type { EcadThemeMode } from '../theme-mode.js'
import type { ViewPreset } from './types.js'
import { VIEWPORT_COPY } from './copy.js'

export interface ViewerUIState {
  surface?:string
  lighting?:boolean
  shading: ShadingMode
  sectionAxis: SectionAxis | null
  sectionPercent: number
  sectionFlipped: boolean
  gridVisible: boolean
  axesVisible: boolean
  shadowsVisible: boolean
  view: ViewPreset | null
}

export interface ViewerUIActions {
  onSurface?(color:string):void
  onLight?():void
  onFit(): void
  onShading(mode: ShadingMode): void
  onSectionAxis(axis: SectionAxis | null): void
  onSectionPercent(percent: number): void
  onSectionFlip(): void
  onSectionReset(): void
  onView(view: ViewPreset): void
  onToggleGrid(): void
  onToggleAxes(): void
  onToggleShadows(): void
  onGizmoPointer(clientX: number, clientY: number): void
}

const VIEW_BUTTONS: readonly ViewPreset[] = ['iso', 'front', 'top', 'right']

const SECTION_ITEMS: readonly (SectionAxis | 'none')[] = ['none', 'x', 'y', 'z']

const ICONS = {
  fit: '<path d="M4 9V4h5"/><path d="M20 9V4h-5"/><path d="M4 15v5h5"/><path d="M20 15v5h-5"/>',
  materials:
    '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M12 12l8-4.5v9L12 21z" fill="currentColor" fill-opacity=".3" stroke="none"/><path d="M12 12l8-4.5v9M12 12v9M12 12L4 7.5"/>',
  solid:
    '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" fill="currentColor" fill-opacity=".35"/><path d="M12 12l8-4.5v9L12 21z" fill="currentColor" fill-opacity=".6"/>',
  glass:
    '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M4 7.5l8 4.5 8-4.5" opacity=".55"/><path d="M12 12v9" opacity=".4"/><path d="M14.5 9.3l3 1.7"/>',
  wireframe:
    '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M4 16.5l8-4.5 8 4.5M12 12l8-4.5M12 12L4 7.5M12 12v5"/>',
  outline: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M12 12l8-4.5v9L12 21z" fill="currentColor" fill-opacity=".14"/>',
  section:
    '<circle cx="6" cy="6" r="2.6"/><circle cx="6" cy="18" r="2.6"/><path d="M8.2 7.8L20 16"/><path d="M8.2 16.2L20 8"/>',
  flip: '<path d="M8 7l-4 5 4 5"/><path d="M16 7l4 5-4 5"/><path d="M4 12h16"/>',
  reset: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/>',
  grid: '<path d="M9 3L7 21"/><path d="M17 3l-2 18"/><path d="M4 9h16"/><path d="M3 15h16"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2.5 12h3M18.5 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  caret: '<path d="M6 9l6 6 6-6"/>',
} as const

function icon(name: keyof typeof ICONS): string {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`
}

function shadingIconName(mode: ShadingMode): keyof typeof ICONS {
  return mode === 'render' ? 'materials' : mode
}

const STYLE_ID = 'dsh3d-viewport-ui-style'
const STYLE_TEXT = /* css */ `
.dsh3d-ui {
  --dsh3d-fg: #262b33;
  --dsh3d-surface: rgb(255 255 255 / .95);
  --dsh3d-border: #DFDFD7;
  --dsh3d-toolbar-shadow: 0 1px 2px rgba(15, 23, 42, .06), 0 6px 18px rgba(15, 23, 42, .12);
  --dsh3d-divider: rgba(15, 23, 42, .11);
  --dsh3d-control-fg: #3b424c;
  --dsh3d-hover: #eceff2;
  --dsh3d-active: #EBF4EE;
  --dsh3d-active-fg: #1F6B43;
  --dsh3d-view-fg: #474f5a;
  --dsh3d-menu-shadow: 0 8px 24px rgba(15, 23, 42, .15);
  --dsh3d-muted: #69717c;
  --dsh3d-slider: #4f7fc9;
  --dsh3d-section-active: #B45309;
  --dsh3d-section-active-bg: #FEF6E7;
  position: absolute;
  inset: 0;
  z-index: 5;
  pointer-events: none;
  color: var(--dsh3d-fg);
  font: 400 12px/1.25 -apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", system-ui, sans-serif;
  -webkit-user-select: none;
  user-select: none;
}
.dsh3d-ui[data-theme="dark"] {
  --dsh3d-fg: #e4e8ef;
  --dsh3d-surface: #181d25;
  --dsh3d-border: rgba(255, 255, 255, .11);
  --dsh3d-toolbar-shadow: 0 1px 2px rgba(0, 0, 0, .42), 0 6px 18px rgba(0, 0, 0, .48);
  --dsh3d-divider: rgba(255, 255, 255, .13);
  --dsh3d-control-fg: #c6ccd6;
  --dsh3d-hover: rgba(255, 255, 255, .075);
  --dsh3d-active: rgba(255, 255, 255, .13);
  --dsh3d-active-fg: #ffffff;
  --dsh3d-view-fg: #b7beca;
  --dsh3d-menu-shadow: 0 8px 24px rgba(0, 0, 0, .52);
  --dsh3d-muted: #8d95a3;
  --dsh3d-slider: #6b9ce8;
  --dsh3d-section-active: #f5c069;
  --dsh3d-section-active-bg: rgba(245, 192, 105, .16);
}
.dsh3d-ui * { box-sizing: border-box; }
.dsh3d-toolbar {
  pointer-events: auto;
  position: absolute;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 2px;
  height: 36px;
  padding: 0 6px;
  background: var(--dsh3d-surface);
  border: 1px solid var(--dsh3d-border);
  border-radius: 10px;
  box-shadow: var(--dsh3d-toolbar-shadow);
  white-space: nowrap;
}
.dsh3d-toolbar{backdrop-filter:blur(8px)}
.dsh3d-ui .dsh3d-select-btn.active{color:var(--dsh3d-section-active);background:var(--dsh3d-section-active-bg)}
.dsh3d-menu-item i{flex:none;width:14px;height:14px;border:1px solid color-mix(in srgb,currentColor 28%,transparent);border-radius:50%;box-shadow:inset 0 0 0 1px rgb(255 255 255 / .18)}
.dsh3d-icon-btn[data-action=light]{font-size:15px;line-height:1}
.dsh3d-instruction{position:absolute;bottom:12px;left:12px;padding:5px 11px;border:1px solid var(--dsh3d-border);border-radius:99px;background:color-mix(in srgb,var(--dsh3d-surface) 78%,transparent);backdrop-filter:blur(8px);color:var(--dsh3d-muted);font-size:11px;line-height:1.25;pointer-events:none}
.dsh3d-order-cta{padding:5px 10px;border:1px solid transparent;border-radius:999px;background:#EBF4EE;color:#1F6B43;font-size:12px;font-weight:600;line-height:1.25;cursor:pointer}
.dsh3d-order-cta:hover{background:#DCEBE1}
body[data-ds-dark-theme] .dsh3d-order-cta{background:rgba(31,107,67,.3);border-color:rgba(132,215,170,.4);color:#9be0bb}
body[data-ds-dark-theme] .dsh3d-order-cta:hover{background:rgba(31,107,67,.45)}
.dsh3d-divider {
  width: 1px;
  height: 18px;
  margin: 0 5px;
  background: var(--dsh3d-divider);
  flex: none;
}
.dsh3d-icon-btn,
.dsh3d-view-btn,
.dsh3d-select-btn,
.dsh3d-menu-item {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--dsh3d-control-fg);
  font: inherit;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  padding: 0;
}
.dsh3d-icon-btn { width: 28px; height: 26px; flex: none; }
.dsh3d-icon-btn:hover,
.dsh3d-view-btn:hover,
.dsh3d-select-btn:hover,
.dsh3d-menu-item:hover { background: var(--dsh3d-hover); }
.dsh3d-icon-btn.active,
.dsh3d-select-btn.active { background: var(--dsh3d-active); color: var(--dsh3d-active-fg); }
.dsh3d-icon-btn svg,
.dsh3d-select-btn svg,
.dsh3d-menu-item svg { width: 15px; height: 15px; flex: none; }
.dsh3d-view-btn { height: 26px; padding: 0 8px; font-size: 11px; font-weight: 500; letter-spacing: .01em; color: var(--dsh3d-view-fg); }
.dsh3d-view-btn[aria-pressed="true"] { background: var(--dsh3d-active); color: var(--dsh3d-active-fg); }
.dsh3d-menu-wrap { position: relative; display: flex; flex: none; }
.dsh3d-select-btn { gap: 5px; height: 26px; padding: 0 6px; font-size: 11px; }
.dsh3d-select-btn .dsh3d-caret { width: 11px; height: 11px; opacity: .5; margin-left: 1px; }
.dsh3d-menu {
  pointer-events: auto;
  position: absolute;
  top: calc(100% + 9px);
  left: 0;
  min-width: 152px;
  padding: 4px;
  background: var(--dsh3d-surface);
  border: 1px solid var(--dsh3d-border);
  border-radius: 9px;
  box-shadow: var(--dsh3d-menu-shadow);
  display: flex;
  flex-direction: column;
  gap: 1px;
  z-index: 20;
}
.dsh3d-menu[hidden] { display: none; }
.dsh3d-menu-item {
  justify-content: flex-start;
  gap: 8px;
  height: 28px;
  padding: 0 8px;
  font-size: 12px;
  text-align: left;
  white-space: nowrap;
  width: 100%;
}
.dsh3d-menu-item svg { opacity: .75; }
.dsh3d-menu-item[aria-checked="true"] { background: var(--dsh3d-active); font-weight: 500; color: var(--dsh3d-active-fg); }
.dsh3d-section-controls { display: flex; align-items: center; gap: 2px; flex: none; }
.dsh3d-section-controls[hidden] { display: none; }
.dsh3d-section-slider { width: 92px; margin: 0 4px; accent-color: var(--dsh3d-slider); height: 20px; }
.dsh3d-settings {
  left: auto;
  right: 0;
  min-width: 224px;
  padding: 10px 12px;
  gap: 0;
}
.dsh3d-settings h4 {
  margin: 0 0 6px;
  font-size: 10px;
  font-weight: 600;
  color: var(--dsh3d-muted);
  text-transform: uppercase;
  letter-spacing: .07em;
}
.dsh3d-settings label { display: flex; align-items: center; gap: 8px; height: 26px; font-size: 12px; cursor: pointer; }
.dsh3d-settings input { accent-color: var(--dsh3d-slider); margin: 0; }
.dsh3d-hint {
  margin: 8px 0 0;
  padding-top: 8px;
  border-top: 1px solid var(--dsh3d-border);
  color: var(--dsh3d-muted);
  font-size: 11px;
  line-height: 1.55;
  white-space: normal;
}
.dsh3d-ui.compact .dsh3d-toolbar {
  left: 10px;
  transform: none;
  max-width: calc(100% - 20px);
  height: auto;
  min-height: 36px;
  flex-wrap: wrap;
  white-space: normal;
  padding: 4px 6px;
  row-gap: 2px;
}
.dsh3d-gizmo-hit {
  pointer-events: auto;
  position: absolute;
  top: 12px;
  right: 12px;
  width: 96px;
  height: 96px;
  cursor: pointer;
}
`

function ensureStyle(doc: Document): void {
  let style = doc.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (!style) {
    style = doc.createElement('style')
    style.id = STYLE_ID
    doc.head.appendChild(style)
  }
  // Keep the rule text in sync with the loaded bundle. A plugin hot reload
  // reuses the same document, so leaving an older style element untouched
  // would keep stale light-only colours after the theme CSS changes.
  if (style.textContent !== STYLE_TEXT) {
    style.textContent = STYLE_TEXT
  }
}

/**
 * Floating toolbar + orientation-gizmo hit area rendered as DOM overlays above
 * the canvas. Purely a view over the viewer state; the viewer owns all logic.
 */
export class ViewerUI {
  readonly root: HTMLDivElement

  private readonly actions: ViewerUIActions
  private readonly doc: Document
  private readonly toolbar: HTMLDivElement
  private readonly shadingLabelEl: HTMLSpanElement
  private readonly shadingIconEl: HTMLSpanElement
  private readonly sectionLabelEl: HTMLSpanElement
  private readonly sectionButton: HTMLButtonElement
  private readonly sectionControls: HTMLDivElement
  private readonly slider: HTMLInputElement
  private readonly shadingItems: HTMLButtonElement[]
  private readonly sectionItems: HTMLButtonElement[]
  private readonly viewButtons: HTMLButtonElement[]
  private readonly gridButton: HTMLButtonElement
  private readonly settingInputs: Record<'grid' | 'axes' | 'shadows', HTMLInputElement>
  private readonly gizmoHit: HTMLDivElement
  private openWrap: HTMLElement | null = null
  private state: ViewerUIState | null = null

  constructor(container: HTMLElement, actions: ViewerUIActions,board=false) {
    this.actions = actions
    this.doc = container.ownerDocument
    ensureStyle(this.doc)

    const swatches=board?{green:'#1F6B43',blue:'#1E60B5',black:'#242624',copper:'#b66c42'}:
      {steel:'#7b858b',aluminum:'#c2c8ce',resin:'#efe9dd',nylon:'#d6d2bb'}
    const materials=Object.entries(swatches).map(([key,color])=>
      `<button class="dsh3d-menu-item" type="button" role="menuitemradio" data-surface="${color}" data-material="${key}">
        <i style="background:${color}"></i><span></span></button>`).join('')
    const shadingItemsHtml = SHADING_MODES.map(
      (mode) =>
        `<button class="dsh3d-menu-item" type="button" role="menuitemradio" aria-checked="false" data-shading="${mode.id}">${icon(shadingIconName(mode.id))}<span>${VIEWPORT_COPY.shadingMode(mode.id)}</span></button>`,
    ).join('')
    const sectionItemsHtml = SECTION_ITEMS.map(
      (value) =>
        `<button class="dsh3d-menu-item" type="button" role="menuitemradio" aria-checked="false" data-section-axis="${value}"><span>${VIEWPORT_COPY.sectionItem(value)}</span></button>`,
    ).join('')
    const viewButtonsHtml = VIEW_BUTTONS.map(
      (view) =>
        `<button class="dsh3d-view-btn" type="button" data-view="${view}" aria-pressed="false" title="${VIEWPORT_COPY.viewTitle(view)}">${VIEWPORT_COPY.viewLabel(view)}</button>`,
    ).join('')

    this.root = this.doc.createElement('div')
    this.root.className = 'dsh3d-ui'
    this.root.dataset.theme = 'light'
    this.root.innerHTML = `
      <div class="dsh3d-toolbar" role="toolbar" aria-label="${VIEWPORT_COPY.toolbar}">
        <button class="dsh3d-icon-btn" type="button" data-action="fit" aria-label="${VIEWPORT_COPY.fit}" title="${VIEWPORT_COPY.fitTitle}">${icon('fit')}</button>
        <span class="dsh3d-divider"></span>
        <div class="dsh3d-menu-wrap" data-menu="shading">
          <button class="dsh3d-select-btn" type="button" data-menu-toggle aria-haspopup="menu" aria-expanded="false" aria-label="${VIEWPORT_COPY.shading}" title="${VIEWPORT_COPY.shadingTitle}">
            <span class="dsh3d-select-icon" data-icon="shading">${icon('materials')}</span>
            <span class="dsh3d-select-label" data-label="shading">${VIEWPORT_COPY.shadingMode('render')}</span>
            <span class="dsh3d-caret">${icon('caret')}</span>
          </button>
          <div class="dsh3d-menu" role="menu" aria-label="${VIEWPORT_COPY.shading}" hidden>${materials}${shadingItemsHtml}</div>
        </div>
        <div class="dsh3d-menu-wrap" data-menu="section">
          <button class="dsh3d-select-btn" type="button" data-menu-toggle aria-haspopup="menu" aria-expanded="false" aria-label="${VIEWPORT_COPY.section}" title="${VIEWPORT_COPY.sectionTitle}">
            <span class="dsh3d-select-icon">${icon('section')}</span>
            <span class="dsh3d-select-label" data-label="section">${VIEWPORT_COPY.section}</span>
            <span class="dsh3d-caret">${icon('caret')}</span>
          </button>
          <div class="dsh3d-menu" role="menu" aria-label="${VIEWPORT_COPY.section}" hidden>${sectionItemsHtml}</div>
        </div>
        <div class="dsh3d-section-controls" hidden>
          <input class="dsh3d-section-slider" type="range" min="0" max="100" step="0.5" value="50" aria-label="${VIEWPORT_COPY.sectionPosition}">
          <button class="dsh3d-icon-btn" type="button" data-action="flip" aria-label="${VIEWPORT_COPY.sectionFlip}" title="${VIEWPORT_COPY.sectionFlipTitle}">${icon('flip')}</button>
          <button class="dsh3d-icon-btn" type="button" data-action="section-reset" aria-label="${VIEWPORT_COPY.sectionReset}" title="${VIEWPORT_COPY.sectionResetTitle}">${icon('reset')}</button>
        </div>
        <span class="dsh3d-divider"></span>
        <div class="dsh3d-views" role="group" aria-label="${VIEWPORT_COPY.views}">${viewButtonsHtml}</div>
        <span class="dsh3d-divider"></span>
        <button class="dsh3d-icon-btn active" type="button" data-action="grid" aria-label="${VIEWPORT_COPY.toggleGrid}" aria-pressed="true" title="${VIEWPORT_COPY.gridTitle}">${icon('grid')}</button>
        <button class="dsh3d-icon-btn active" type="button" data-action="light" aria-pressed="true">☼</button>
        <div class="dsh3d-menu-wrap" data-menu="settings">
          <button class="dsh3d-icon-btn" type="button" data-menu-toggle aria-haspopup="dialog" aria-expanded="false" aria-label="${VIEWPORT_COPY.settings}" title="${VIEWPORT_COPY.settingsTitle}">${icon('settings')}</button>
          <div class="dsh3d-menu dsh3d-settings" role="dialog" aria-label="${VIEWPORT_COPY.settings}" hidden>
            <h4>${VIEWPORT_COPY.settingsView}</h4>
            <label><input type="checkbox" data-setting="grid" checked><span data-setting-label="grid">${VIEWPORT_COPY.settingGrid}</span></label>
            <label><input type="checkbox" data-setting="axes" checked><span data-setting-label="axes">${VIEWPORT_COPY.settingAxes}</span></label>
            <label><input type="checkbox" data-setting="shadows" checked><span data-setting-label="shadows">${VIEWPORT_COPY.settingShadows}</span></label>
            <p class="dsh3d-hint">${VIEWPORT_COPY.shortcuts}</p>
          </div>
        </div>
      </div>
      <span class="dsh3d-instruction"></span>
      <div class="dsh3d-gizmo-hit" aria-label="${VIEWPORT_COPY.gizmo}" title="${VIEWPORT_COPY.gizmoTitle}"></div>
    `
    container.appendChild(this.root)

    this.toolbar = this.root.querySelector<HTMLDivElement>('.dsh3d-toolbar')!
    this.shadingLabelEl = this.root.querySelector<HTMLSpanElement>('[data-label="shading"]')!
    this.shadingIconEl = this.root.querySelector<HTMLSpanElement>('[data-icon="shading"]')!
    this.sectionLabelEl = this.root.querySelector<HTMLSpanElement>('[data-label="section"]')!
    this.sectionButton = this.root.querySelector<HTMLButtonElement>('[data-menu="section"] [data-menu-toggle]')!
    this.sectionControls = this.root.querySelector<HTMLDivElement>('.dsh3d-section-controls')!
    this.slider = this.root.querySelector<HTMLInputElement>('.dsh3d-section-slider')!
    this.shadingItems = [...this.root.querySelectorAll<HTMLButtonElement>('[data-shading]')]
    this.sectionItems = [...this.root.querySelectorAll<HTMLButtonElement>('[data-section-axis]')]
    this.viewButtons = [...this.root.querySelectorAll<HTMLButtonElement>('[data-view]')]
    this.gridButton = this.root.querySelector<HTMLButtonElement>('[data-action="grid"]')!
    this.settingInputs = {
      grid: this.root.querySelector<HTMLInputElement>('[data-setting="grid"]')!,
      axes: this.root.querySelector<HTMLInputElement>('[data-setting="axes"]')!,
      shadows: this.root.querySelector<HTMLInputElement>('[data-setting="shadows"]')!,
    }
    this.gizmoHit = this.root.querySelector<HTMLDivElement>('.dsh3d-gizmo-hit')!

    this.root.addEventListener('click', this.handleClick)
    this.root.addEventListener('input', this.handleInput)
    this.root.addEventListener('change', this.handleChange)
    this.gizmoHit.addEventListener('pointerdown', this.handleGizmoDown)
    this.doc.addEventListener('pointerdown', this.handleDocPointerDown, true)
    this.doc.addEventListener('keydown', this.handleDocKeyDown, true)
  }

  /** Left-align the toolbar on narrow containers so it does not hit the gizmo. */
  setCompact(compact: boolean): void {
    this.root.classList.toggle('compact', compact)
  }

  /** Switch the floating toolbar/menu palette to the host theme. */
  setTheme(theme: EcadThemeMode): void {
    this.root.dataset.theme = theme
  }

  /** Rendered toolbar height in CSS pixels (0 in headless DOMs). */
  toolbarHeight(): number {
    return this.toolbar.offsetHeight
  }

  /** Position the clickable gizmo square to match the rendered gizmo. */
  setGizmoTop(top: number): void {
    this.gizmoHit.style.top = `${Math.round(top)}px`
  }

  /** Re-read every label, aria-label and tooltip from the active locale. */
  refreshCopy(): void {
    const setLabel = (selector: string, label: string): void => {
      this.root.querySelector<HTMLElement>(selector)?.setAttribute('aria-label', label)
    }
    const setTitle = (selector: string, title: string): void => {
      this.root.querySelector<HTMLElement>(selector)?.setAttribute('title', title)
    }

    setLabel('.dsh3d-toolbar', VIEWPORT_COPY.toolbar)
    setLabel('[data-action="fit"]', VIEWPORT_COPY.fit)
    setTitle('[data-action="fit"]', VIEWPORT_COPY.fitTitle)

    this.root.querySelector('.dsh3d-instruction')!.textContent=VIEWPORT_COPY.hint
    setLabel('[data-action="light"]',VIEWPORT_COPY.light)
    setTitle('[data-action="light"]',VIEWPORT_COPY.light)
    for(const item of this.root.querySelectorAll<HTMLElement>('[data-material]')){
      item.querySelector('span')!.textContent=VIEWPORT_COPY.materials[item.dataset.material!]!
    }
    const shadingButton = '[data-menu="shading"] [data-menu-toggle]'
    setLabel(shadingButton, VIEWPORT_COPY.shading)
    setTitle(shadingButton, VIEWPORT_COPY.shadingTitle)
    setLabel('[data-menu="shading"] .dsh3d-menu', VIEWPORT_COPY.shading)
    for (const item of this.shadingItems) {
      const mode = item.dataset.shading as ShadingMode
      const label = item.querySelector('span')
      if (label) label.textContent = VIEWPORT_COPY.shadingMode(mode)
    }

    const sectionButton = '[data-menu="section"] [data-menu-toggle]'
    setLabel(sectionButton, VIEWPORT_COPY.section)
    setTitle(sectionButton, VIEWPORT_COPY.sectionTitle)
    setLabel('[data-menu="section"] .dsh3d-menu', VIEWPORT_COPY.section)
    for (const item of this.sectionItems) {
      const value = item.dataset.sectionAxis as SectionAxis | 'none'
      const label = item.querySelector('span')
      if (label) label.textContent = VIEWPORT_COPY.sectionItem(value)
    }
    const axis = this.state?.sectionAxis ?? null
    this.sectionLabelEl.textContent = axis ? VIEWPORT_COPY.sectionCut(axis) : VIEWPORT_COPY.section

    setLabel('.dsh3d-section-slider', VIEWPORT_COPY.sectionPosition)
    setLabel('[data-action="flip"]', VIEWPORT_COPY.sectionFlip)
    setTitle('[data-action="flip"]', VIEWPORT_COPY.sectionFlipTitle)
    setLabel('[data-action="section-reset"]', VIEWPORT_COPY.sectionReset)
    setTitle('[data-action="section-reset"]', VIEWPORT_COPY.sectionResetTitle)

    setLabel('.dsh3d-views', VIEWPORT_COPY.views)
    for (const button of this.viewButtons) {
      const view = button.dataset.view as ViewPreset
      button.textContent = VIEWPORT_COPY.viewLabel(view)
      button.title = VIEWPORT_COPY.viewTitle(view)
    }

    setLabel('[data-action="grid"]', VIEWPORT_COPY.toggleGrid)
    setTitle('[data-action="grid"]', VIEWPORT_COPY.gridTitle)
    const settingsButton = '[data-menu="settings"] [data-menu-toggle]'
    setLabel(settingsButton, VIEWPORT_COPY.settings)
    setTitle(settingsButton, VIEWPORT_COPY.settingsTitle)
    setLabel('.dsh3d-settings', VIEWPORT_COPY.settings)
    const heading = this.root.querySelector<HTMLElement>('.dsh3d-settings h4')
    if (heading) heading.textContent = VIEWPORT_COPY.settingsView
    const settingLabels: Record<'grid' | 'axes' | 'shadows', string> = {
      grid: VIEWPORT_COPY.settingGrid,
      axes: VIEWPORT_COPY.settingAxes,
      shadows: VIEWPORT_COPY.settingShadows,
    }
    for (const setting of ['grid', 'axes', 'shadows'] as const) {
      const label = this.root.querySelector<HTMLElement>(`[data-setting-label="${setting}"]`)
      if (label) label.textContent = settingLabels[setting]
    }
    const hint = this.root.querySelector<HTMLElement>('.dsh3d-hint')
    if (hint) hint.innerHTML = VIEWPORT_COPY.shortcuts
    setLabel('.dsh3d-gizmo-hit', VIEWPORT_COPY.gizmo)
    setTitle('.dsh3d-gizmo-hit', VIEWPORT_COPY.gizmoTitle)

    this.shadingLabelEl.textContent = VIEWPORT_COPY.shadingMode(this.state?.shading ?? 'render')
  }

  /** Update every control from the viewer state. */
  sync(state: ViewerUIState): void {
    this.state = state
    this.refreshCopy()
    const light=this.root.querySelector<HTMLElement>('[data-action="light"]')!
    light.classList.toggle('active',state.lighting!==false)
    light.setAttribute('aria-pressed',String(state.lighting!==false))
    for(const item of this.root.querySelectorAll<HTMLElement>('[data-surface]')){
      item.setAttribute('aria-checked',String(item.dataset.surface===state.surface))
    }
    this.shadingIconEl.innerHTML = icon(shadingIconName(state.shading))
    for (const item of this.shadingItems) {
      item.setAttribute('aria-checked', String(!state.surface && item.dataset.shading === state.shading))
    }
    for (const item of this.sectionItems) {
      const value = state.sectionAxis ?? 'none'
      item.setAttribute('aria-checked', String(item.dataset.sectionAxis === value))
    }
    const hasSection = state.sectionAxis !== null
    this.sectionButton.classList.toggle('active', hasSection)
    this.sectionControls.hidden = !hasSection
    if (this.doc.activeElement !== this.slider || !hasSection) {
      this.slider.value = String(state.sectionPercent)
    }
    for (const button of this.viewButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.view === state.view))
    }
    this.gridButton.classList.toggle('active', state.gridVisible)
    this.gridButton.setAttribute('aria-pressed', String(state.gridVisible))
    this.settingInputs.grid.checked = state.gridVisible
    this.settingInputs.axes.checked = state.axesVisible
    this.settingInputs.shadows.checked = state.shadowsVisible
  }

  dispose(): void {
    this.closeMenus()
    this.root.removeEventListener('click', this.handleClick)
    this.root.removeEventListener('input', this.handleInput)
    this.root.removeEventListener('change', this.handleChange)
    this.gizmoHit.removeEventListener('pointerdown', this.handleGizmoDown)
    this.doc.removeEventListener('pointerdown', this.handleDocPointerDown, true)
    this.doc.removeEventListener('keydown', this.handleDocKeyDown, true)
    this.root.remove()
  }

  private closeMenus(except: HTMLElement | null = null): void {
    for (const wrap of this.root.querySelectorAll<HTMLElement>('.dsh3d-menu-wrap')) {
      if (wrap === except) continue
      const menu = wrap.querySelector<HTMLElement>('.dsh3d-menu')
      const toggle = wrap.querySelector<HTMLElement>('[data-menu-toggle]')
      if (menu) menu.hidden = true
      toggle?.setAttribute('aria-expanded', 'false')
    }
    this.openWrap = except
  }

  private toggleMenu(wrap: HTMLElement): void {
    const menu = wrap.querySelector<HTMLElement>('.dsh3d-menu')
    const toggle = wrap.querySelector<HTMLElement>('[data-menu-toggle]')
    if (!menu || !toggle) return
    const willOpen = menu.hidden
    this.closeMenus(willOpen ? wrap : null)
    menu.hidden = !willOpen
    toggle.setAttribute('aria-expanded', String(willOpen))
  }

  private handleClick = (event: Event): void => {
    const target = event.target as HTMLElement | null
    if (!target) return

    const toggle = target.closest<HTMLElement>('[data-menu-toggle]')
    if (toggle) {
      const wrap = toggle.closest<HTMLElement>('.dsh3d-menu-wrap')
      if (wrap) this.toggleMenu(wrap)
      return
    }

    const surface=target.closest<HTMLElement>('[data-surface]')
    if(surface){
      this.actions.onSurface?.(surface.dataset.surface!)
      this.closeMenus()
      return
    }
    const shading = target.closest<HTMLElement>('[data-shading]')
    if (shading) {
      this.actions.onShading(shading.dataset.shading as ShadingMode)
      this.closeMenus()
      return
    }

    const section = target.closest<HTMLElement>('[data-section-axis]')
    if (section) {
      const value = section.dataset.sectionAxis
      this.actions.onSectionAxis(value === 'none' || !value ? null : (value as SectionAxis))
      this.closeMenus()
      return
    }

    const view = target.closest<HTMLElement>('[data-view]')
    if (view) {
      this.actions.onView(view.dataset.view as ViewPreset)
      return
    }

    const action = target.closest<HTMLElement>('[data-action]')
    if (action) {
      switch (action.dataset.action) {
        case 'light':
          this.actions.onLight?.()
          break
        case 'fit':
          this.actions.onFit()
          break
        case 'grid':
          this.actions.onToggleGrid()
          break
        case 'flip':
          this.actions.onSectionFlip()
          break
        case 'section-reset':
          this.actions.onSectionReset()
          break
        default:
          break
      }
    }
  }

  private handleInput = (event: Event): void => {
    const target = event.target
    if (target === this.slider) {
      this.actions.onSectionPercent(Number(this.slider.value))
    }
  }

  private handleChange = (event: Event): void => {
    const target = event.target as HTMLInputElement | null
    const setting = target?.dataset?.setting
    if (!setting) return
    if (setting === 'grid') this.actions.onToggleGrid()
    else if (setting === 'axes') this.actions.onToggleAxes()
    else if (setting === 'shadows') this.actions.onToggleShadows()
  }

  private handleDocPointerDown = (event: Event): void => {
    if (!this.openWrap) return
    const target = event.target as Node | null
    if (target && this.openWrap.contains(target)) return
    this.closeMenus()
  }

  private handleGizmoDown = (event: PointerEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    this.actions.onGizmoPointer(event.clientX, event.clientY)
  }

  private handleDocKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && this.openWrap) {
      this.closeMenus()
    }
  }
}