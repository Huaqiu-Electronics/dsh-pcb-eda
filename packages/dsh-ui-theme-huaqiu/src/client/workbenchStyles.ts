export const workbenchCss = `
/* Scope pale inks to the pine sidebar. Sheets, dialogs and drawings retain their own ink. */
:is([data-pane="sidebar"], [class*="sidebarCol"], [class$="_root"]:has(> [class*="_logoRow"])) {
  --dsw-alias-label-primary: #f5eee1;
  --dsw-alias-label-secondary: #d2e2d5;
  --dsw-alias-label-tertiary: #becfc4;
  --dsw-alias-interactive-bg-hover: #255245;
  --dsw-alias-interactive-bg-active: #356151;
  --dsw-alias-button-elevated-fill: #245245;
  --dsw-alias-button-floating-hover: #356151;
  color: #f5eee1;
  background-color: var(--dsw-specific-sidebar-fill);
}
[data-hardware-destinations] button[data-destination][aria-pressed="true"] {
  background: #194c3d !important;
  color: #faf3e6 !important;
  border-color: #678a73 !important;
}
[data-hardware-destination] [data-hardware-header] { box-shadow: inset 0 -1px #af80594d; }
[data-hardware-destination="pcb"], [data-ecad-kind="pcb"] {
  box-shadow: inset 0 0 0 1px #527660;
}
:is([data-pane="sidebar"], [class*="sidebarCol"]) [aria-current="page"] {
  box-shadow: inset 3px 0 #d69365;
}
.hq-copperbean-trigger, .hq-copperbean-panel button {
  border: 0; cursor: pointer; background: transparent; color: inherit; font: inherit;
}
.hq-copperbean-trigger {
  width: 34px; height: 36px; flex: none; display: grid; place-items: center; border-radius: 6px; padding: 0;
}
.hq-copperbean-trigger:hover, .hq-copperbean-trigger[aria-expanded="true"] { background: #325c4d; }
.hq-copperbean-panel {
  position: fixed; z-index: 1000; left: 12px; bottom: 64px;
  box-sizing: border-box; width: min(206px, calc(100vw - 24px)); max-height: calc(100dvh - 76px); overflow: auto;
  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1);
  border: 1px solid #a87d59; border-radius: 8px; padding: 10px 12px 12px;
  box-shadow: 0 6px 22px #102b2228;
}
.hq-copperbean-heading { display: flex; align-items: center; justify-content: space-between; font-size: 14px; }
.hq-copperbean-heading button { font-size: 20px; line-height: 24px; width: 28px; border-radius: 4px; }
.hq-copperbean-portrait {
  width: 100%; display: grid; place-items: center; padding: 6px; border-radius: 5px;
  background: radial-gradient(#7e85633d 1px, transparent 1px) 0 0 / 9px 9px !important;
}
.hq-copperbean-panel p { margin: 8px 0 0; font-size: 12px; line-height: 1.5; text-align: center; }
.hq-copperbean-trigger:focus-visible, .hq-copperbean-panel button:focus-visible { outline: 2px solid #cb915e; outline-offset: -2px; }
@media (prefers-reduced-motion: no-preference) {
  .hq-copperbean-portrait img[data-greeting="true"] { animation: hq-copperbean-wave .58s ease-in-out; transform-origin: 50% 92%; }
  @keyframes hq-copperbean-wave { 30% { transform: translateY(-4px) rotate(-9deg); } 65% { transform: rotate(6deg); } }
}
`
