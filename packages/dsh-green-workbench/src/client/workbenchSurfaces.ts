/**
 * The surfaces a token override cannot reach.
 *
 * `theme.overrideTokens` only moves `--dsw-*` values. Anything that has to
 * *select* a host element, or override a value the host sets inline or through
 * its own stylesheet, needs a rule — so this sheet ships as one `<style>`
 * element installed for the plugin's lifetime and removed when it unloads.
 *
 * Every selector here names host structure (a CSS-module class suffix, a
 * data-attribute, a legacy menu container). That coupling is the point of a
 * skin and also its only failure mode: if a host class is renamed the rule goes
 * quiet rather than wrong, so the tests pin the hooks the skin depends on.
 */

const SURFACE_ATTRIBUTE = 'data-hq-workbench-surfaces'

export const WORKBENCH_CSS = `
[class$="_brandIdentity"]:has(.hq-workbench-wordmark) {
  column-gap: 15px;
}
.hq-workbench-wordmark {
  display: inline-flex;
  align-items: baseline;
  column-gap: 9px;
  white-space: nowrap;
  font-family: "Microsoft YaHei UI", "PingFang SC", sans-serif;
}
.hq-workbench-wordmark > strong {
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  line-height: 18px;
  font-weight: 600;
  letter-spacing: 0.09em;
}
.hq-workbench-wordmark > small {
  color: var(--dsw-alias-label-secondary);
  font-size: 9px;
  line-height: 12px;
  font-weight: 400;
  letter-spacing: 0.04em;
}
/* Landing-page hero: the copy is installed by landingHero.ts, styled here so
   it follows the same light/dark tokens as the rest of the skin. */
[data-hq-workbench-hero-title] {
  font-size: 32px;
  line-height: 40px;
  font-weight: 700;
  letter-spacing: 0.04em;
}
[data-hq-workbench-hero-badge] {
  display: none !important;
}
[data-hq-workbench-hero-subtitle] {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-family: "Microsoft YaHei UI", "PingFang SC", sans-serif;
  font-size: 14px;
  line-height: 20px;
  text-align: center;
}
:is([data-pane="sidebar"], [class*="sidebarCol"], [class$="_root"]:has(> [class*="_logoRow"])) {
  color: var(--dsw-alias-label-primary);
  background-color: var(--dsw-specific-sidebar-fill);
}
/* The desktop preload's shadow menu inherits its text and interaction tokens here. */
body:not([data-ds-dark-theme]) [data-windows-menu] {
  --dsw-alias-label-secondary: #344e42;
  --dsw-alias-interactive-bg-hover: #ccddd1;
}
body:not([data-ds-dark-theme]) :is([data-pane="sidebar"], [class*="sidebarCol"], [class$="_root"]:has(> [class*="_logoRow"])) {
  --dsw-alias-interactive-bg-hover: #d3e1d6;
  --dsw-alias-interactive-bg-active: #c6d9cc;
  --dsw-alias-button-elevated-fill: #d1e1d5;
  --dsw-alias-button-floating-hover: #c6d9cc;
}
body[data-ds-dark-theme] :is([data-pane="sidebar"], [class*="sidebarCol"], [class$="_root"]:has(> [class*="_logoRow"])) {
  --dsw-alias-label-primary: #f5eee1;
  --dsw-alias-label-secondary: #d2e2d5;
  --dsw-alias-label-tertiary: #becfc4;
  --dsw-alias-interactive-bg-hover: #255245;
  --dsw-alias-interactive-bg-active: #356151;
  --dsw-alias-button-elevated-fill: #245245;
  --dsw-alias-button-floating-hover: #356151;
}
body:not([data-ds-dark-theme]) .ew-head {
  background: var(--dsw-specific-sidebar-fill); color: var(--dsw-alias-label-primary);
}
body:not([data-ds-dark-theme]) .ew-head :is(select,button) {
  background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); border-color: #a5b9aa;
}
[data-hardware-destination] [data-hardware-header] { box-shadow: inset 0 -1px #af80594d; }
[data-hardware-destination="pcb"], [data-ecad-kind="pcb"] {
  box-shadow: inset 0 0 0 1px #527660;
}
:is([data-pane="sidebar"], [class*="sidebarCol"]) [aria-current="page"] {
  box-shadow: inset 3px 0 #d69365;
}
`

/**
 * Install the workbench stylesheet for as long as the plugin is mounted.
 *
 * Tagged so the element can be found again (a second activation would otherwise
 * leave two identical sheets in `<head>` and no way to tell them apart).
 *
 * @returns disposer removing the element on unmount.
 */
export function installWorkbenchSurfaces(): () => void {
  const style = document.createElement('style')
  style.setAttribute(SURFACE_ATTRIBUTE, '')
  style.textContent = WORKBENCH_CSS
  document.head.append(style)
  return () => { style.remove() }
}
