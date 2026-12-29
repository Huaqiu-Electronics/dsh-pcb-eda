import stars from './assets/stars.png'
import board from './assets/board.png'
import traces from './assets/traces.svg'
import vias from './assets/vias.svg'
import chip from './assets/chip.svg'
import pins from './assets/pins.svg'
import schematic from './assets/schematic.svg'
import pcb from './assets/pcb.svg'
import threeD from './assets/3d.svg'
import mechanical from './assets/mechanical.svg'
import review from './assets/review.svg'
import manufacture from './assets/manufacture.svg'
import orders from './assets/orders.svg'
import dfm from './assets/dfm.svg'

const railIcons = { schematic, pcb, '3d': threeD, mechanical, review, manufacture, orders, dfm }
const guideIcons = { design: schematic, mechanical, review, manufacture, orders, mechOrder: threeD, dfm }
const sidebar = ':is([data-pane="sidebar"], [class*="_sidebarCol"])'
const frame = '[data-rightbar-col]'
const shell = `[class*="_frame"]:has(> ${frame})`
const dark = 'body[data-ds-dark-theme]'
const light = 'body:not([data-ds-dark-theme])'
const settings = '[data-shortcut-modal="settings"]'

export const WORKBENCH_CSS = `
.hq-workbench-mark {
  display: inline-flex;
  width: 24px;
  height: 24px;
}
.hq-workbench-mark img { width: 100%; height: 100%; }
${dark} .hq-workbench-mark img:first-child,
${light} .hq-workbench-mark img:last-child { display: none; }
[class*="_brandIdentity"]:has(.hq-workbench-wordmark) { column-gap: 8px; }
.hq-workbench-wordmark {
  font: 400 16px/24px "Noto Sans SC", "Microsoft YaHei UI", "PingFang SC", sans-serif;
  color: var(--dsw-alias-label-primary);
  white-space: nowrap;
}
${dark} .hq-workbench-wordmark { font-weight: 600; }
${light} ${shell} {
  background: radial-gradient(ellipse at 0 0, #e6ecef, transparent 46%),
    radial-gradient(ellipse at 100% 100%, #e4eae7, transparent 40%),
    linear-gradient(#f1eee8, #ece8e1);
}
${dark} ${shell} {
  background: radial-gradient(ellipse at 56% 34%, #20334f, transparent 60%), #101a29;
}
${dark} ${shell}::after {
  content: "";
  position: absolute;
  inset: 0;
  background: url('${stars}') center / cover;
  opacity: .45;
  pointer-events: none;
  z-index: -1;
}
${shell} { isolation: isolate; }
${shell}::before { background: transparent; }
${sidebar}, ${sidebar} [class*="_root"]:has(> [class*="_logoRow"]),
.ew-rail.ew-rail {
  color: var(--dsw-alias-label-primary);
  background: transparent;
  border-color: transparent;
}
${sidebar} button[class*="_newSession"] {
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 10px;
  background: var(--dsw-alias-button-elevated-fill);
}
${sidebar} button[class*="_newSession"]:hover {
  background: var(--dsw-alias-button-floating-hover);
}
${shell}[data-sidebar-drawer] > ${sidebar} { background: var(--dsw-specific-sidebar-fill); }
${dark} ${sidebar} {
  --dsw-alias-button-elevated-fill: #364151;
  --dsw-alias-button-floating-hover: #44536a;
  --dsw-alias-interactive-bg-hover: #39475c;
  --dsw-alias-interactive-bg-active: #435571;
  --dsw-alias-label-secondary: #d1dcf1;
  --dsw-alias-label-tertiary: #a9c0e5;
}
${light} [data-windows-menu] {
  --dsw-alias-label-secondary: #4d6070;
  --dsw-alias-interactive-bg-hover: #e3e9ee;
}
${dark} ${shell}:not([data-sidebar-drawer]) > ${sidebar} {
  /* backdrop-filter on the column itself becomes the containing block for its
     fixed-position caption controls (toggle, collapsed New Session), pulling
     them from the caption strip into the logo row. Keep blur on ::before. */
  position: relative;
  isolation: isolate;
  background: transparent;
}
${dark} ${shell}:not([data-sidebar-drawer]) > ${sidebar}::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  background: rgb(255 255 255 / 12%);
  backdrop-filter: blur(22px);
  pointer-events: none;
}
${dark} .ew-rail.ew-rail {
  background: rgb(255 255 255 / 12%);
  backdrop-filter: blur(22px);
}
${dark} ${settings} {
  --dsw-alias-bg-layer-1: #182337;
  --dsw-alias-bg-layer-2: #1c273a;
  --dsw-alias-bg-module-platform: #293952;
  --dsw-alias-settings-card-fill: #233149;
  --dsw-alias-settings-card-stroke: #3c4e69;
  --dsw-alias-border-l2: #35445b;
  --dsw-alias-border-l3: #435572;
  --dsw-alias-border-l4: #506582;
  --dsw-alias-interactive-bg-hover: #30425e;
  --dsw-alias-interactive-bg-active: #395274;
  --dsw-specific-sidebar-nav-item-active: #304b70;
  --dsw-alias-label-tertiary: #afc1db;
  --dsw-alias-label-dimmed: #90a5c1;
  --dsw-alias-state-warn-label: #ffc174;
  --dsw-alias-state-error-primary: #ff929e;
}
${settings}:has([data-hardware-settings]) nav button[aria-current="true"] { border-radius: 30px; }
${light} ${settings}:has([data-hardware-settings]) {
  --dsw-alias-bg-layer-2: #eeebe4;
  border-radius: 16px;
  --dsw-specific-sidebar-nav-item-active: #fbfaf7;
}
${dark} ${settings} nav > div > button[aria-current="true"] {
  color: #d5e7ff;
}
${dark} ${settings}:has([data-hardware-settings]) { border-radius: 18px; }
${dark} ${settings}:has([data-hardware-settings]) nav button:not([aria-current]) {
  color: var(--dsw-alias-label-tertiary);
}
${light} [data-hardware-settings] {
  --hq-tool-card: #f9f7f0;
  --dsw-alias-bg-base: #fefcfa;
  --dsw-alias-bg-layer-3: #e6e4e0;
  --dsw-alias-border-l2: #d7d5d3;
  --dsw-alias-label-primary: #374151;
  --dsw-alias-label-tertiary: #66737e;
  --dsw-alias-link: #446cb7;
  --hq-tool-version: #e8dad0;
  --hq-tool-version-text: #4f4e4e;
}
${dark} [data-hardware-settings] {
  --hq-tool-card: #232e41;
  --dsw-alias-bg-base: #101a29;
  --dsw-alias-bg-layer-3: #3b465b;
  --dsw-alias-link: #a4c5ff;
  --hq-tool-version: #314b66;
  --hq-tool-version-text: #45bfee;
}
[data-hardware-settings] [data-hardware-toolchain-pill][data-tone="ok"] {
  --hq-tool-pill-bg: var(--hq-tool-version);
  --hq-tool-pill-text: var(--hq-tool-version-text);
}
${light} [data-hardware-settings] [data-hardware-toolchain-pill][data-tone="warn"] {
  --hq-tool-pill-bg: #f7cd8a;
  --hq-tool-pill-text: #715133;
}
${light} [data-hardware-settings] [data-hardware-browse] {
  --hq-tool-browse: #f3f1ef;
}
${dark} [data-hardware-settings] { --hq-tool-link-decoration: none; }
${dark} [data-hardware-settings] [data-hardware-browse] svg { display: none; }
[data-hardware-settings] input::placeholder { color: var(--dsw-alias-label-tertiary); }
${dark} ${settings} button[class*="_themeCube"][aria-pressed="true"] {
  background: var(--dsw-specific-sidebar-nav-item-active);
  color: #d5e7ff;
  border-color: var(--dsw-alias-brand-primary);
}
${light} ${shell} > [class*="_centerCol"] {
  border-radius: 20px 0 0;
  box-shadow: 0 0 20px #c8c4bd99;
}
${light} [data-phase="hero"]:has([data-conversation-content]) {
  border-radius: inherit;
  background: linear-gradient(#f4f4f1, #f1efe9 55%, #ece8e1);
}
${dark} [data-phase="hero"]:has([data-conversation-content]),
${dark} ${shell} > [class*="_centerCol"]:has([data-phase="hero"]) { background: transparent; }
[data-phase="hero"]:has([data-conversation-content])::before {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: -1;
  background:
    url('${pins}') 94% 38% / 52px 80px no-repeat,
    url('${chip}') 94.5% 38% / 65px 65px no-repeat,
    url('${vias}') 46% 30% / 74% 38% no-repeat,
    url('${traces}') center 30% / 100% 42% no-repeat;
}
${dark} [data-phase="hero"]:has([data-conversation-content])::before {
  background: url('${board}') right bottom / min(100%, 1080px) auto no-repeat;
  opacity: .25;
}
@media (min-width: 1200px) {
  ${light} [data-phase="hero"]:has([data-conversation-content])::after {
    content: "U1 · QFN-20";
    position: absolute;
    left: 91%;
    top: 48%;
    color: #9aa4ac;
    font: 9px/13px monospace;
    letter-spacing: 1px;
    pointer-events: none;
    z-index: -1;
  }
}
[data-hq-workbench-hero-title] {
  font-size: clamp(24px, 3vw, 34px);
  line-height: 45px;
  font-weight: 400;
  letter-spacing: normal;
}
[data-hq-workbench-hero-badge] {
  display: none;
}
[class*="_headline"]:has([data-hq-workbench-hero-title]) [class*="_fishHitbox"] { display: none; }
[data-phase="hero"] [data-composer-seat] { --dsh-composer-card-max-width: 800px; }
[data-composer-card] {
  background: var(--dsw-specific-input-major);
  border-radius: 22px;
  box-shadow: inset 0 0 0 1px var(--dsw-alias-border-l2);
}
[data-phase="hero"] [data-composer-card] { min-height: 168px; justify-content: space-between; }
[data-phase="hero"] [class*="_heroWorkspaceRow"] button {
  border-radius: 999px;
  min-height: 32px;
}
${light} [class*="_heroWorkspaceRow"] button {
  background: #fbfaf79e;
  border: 1px solid #5c6c7a24;
}
[data-composer-card] button[class*="_primary"] {
  width: 40px;
  height: 40px;
  border-radius: 14px;
  color: white;
  background: linear-gradient(135deg, #8da4b6, #587184);
}
${dark} [data-composer-card] button[class*="_primary"] {
  border-radius: 50%;
  background: linear-gradient(135deg, #19b7ce, #305785);
}
[data-composer-card] button[class*="_primary"]:not(:disabled):hover { filter: brightness(1.12); }
.ew .ew-head {
  background: var(--dsw-specific-sidebar-fill);
  color: var(--dsw-alias-label-primary);
}
.ew .ew-head :is(select,button), .ew button[aria-pressed=true] {
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  border-color: var(--dsw-alias-border-l2);
}
.ew button[aria-pressed=true] { background: var(--dsw-alias-button-primary-dimmed); }
[data-hardware-destination] [data-hardware-header] {
  box-shadow: inset 0 -1px var(--dsw-alias-border-l2);
}
[data-hardware-destination="pcb"], [data-ecad-kind="pcb"] {
  box-shadow: inset 0 0 0 1px var(--dsw-alias-border-l2);
}
${sidebar} [aria-current="page"] { box-shadow: inset 3px 0 var(--dsw-alias-brand-primary); }
.hqpm-nav-icon { color: #6f879a; }
${dark} .hqpm-nav-icon { color: var(--dsw-alias-label-secondary); }
[data-ew-guide] path { display: none; }
[data-ew-guide] {
  display: block;
  background: var(--dsw-alias-label-secondary);
  mask: var(--hq-guide-icon) center / contain no-repeat;
}
${dark} [data-ew-guide] { background: var(--dsw-alias-brand-primary); }
${Object.entries(guideIcons).map(([view, icon]) =>
  `[data-ew-guide="${view}"] { --hq-guide-icon: url('${icon}'); }`
).join('\n')}
.ew-rail button[data-rail-tool] {
  min-height: 61px;
  gap: 7px;
  font-size: 12px;
  font-weight: 400;
  border-radius: 10px;
  color: var(--dsw-alias-label-secondary);
}
.ew-rail:lang(zh) button[data-rail-tool] { font-size: 14px; }
.ew-rail .ew-branch svg { order: 1; width: 10px; }
.ew-rail .ew-tree {
  border: none;
  margin: 0 0 8px;
  padding: 0 0 8px;
  border-bottom: 1px solid var(--dsw-alias-border-l2);
}
.ew-rail .ew-tree button::before { content: none; }
.ew-rail button[data-rail-tool] svg { display: none; }
.ew-rail button[data-rail-tool]::after {
  content: "";
  grid-row: 1;
  width: 20px;
  height: 20px;
  background: currentColor;
  mask: var(--hq-rail-icon) center / contain no-repeat;
}
${dark} .ew-rail button[data-rail-tool]::after {
  width: 24px;
  height: 24px;
  background: var(--dsw-alias-brand-primary);
}
${Object.entries(railIcons).map(([tool, icon]) =>
  `.ew-rail [data-rail-tool="${tool}"] { --hq-rail-icon: url('${icon}'); }`
).join('\n')}
`

export function installWorkbenchSurfaces(): () => void {
  const style = document.createElement('style')
  style.setAttribute('data-hq-workbench-surfaces', '')
  style.textContent = WORKBENCH_CSS
  document.head.append(style)
  return () => { style.remove() }
}
