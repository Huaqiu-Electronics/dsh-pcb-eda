/**
 * Styles for the Plugin Market workspace page and its sidebar panel icon.
 *
 * Inject once into the document head. The page reads DSH's semantic tokens so
 * it follows the active light/dark theme; the fallbacks are the green-workbench
 * palette the prototype was drawn against.
 *
 * The sidebar keeps ownership of the panel row, its hover state and its
 * selection background. Our stylesheet only decorates the panel icon and the
 * update count badge, scoped to the Plugin Market row with `:has(.hqpm-nav-icon)`.
 *
 * @module @huaqiu/dsh-plugin-market/client/styles
 */

export const STYLE_TEXT = `
.hqpm-page {
  --hqpm-bg: var(--dsw-alias-bg-base, #fafbf9);
  --hqpm-surface: var(--dsw-alias-bg-layer-1, #ffffff);
  --hqpm-text: var(--dsw-alias-label-primary, #1f2922);
  --hqpm-text-2: var(--dsw-alias-label-secondary, #5c6b60);
  --hqpm-text-3: var(--dsw-alias-label-tertiary, #7b8a7f);
  --hqpm-border: var(--dsw-alias-border-l2, #e2e8e3);
  --hqpm-border-2: var(--dsw-alias-border-l3, #d7ddd8);
  --hqpm-border-soft: var(--dsw-alias-border-l1, #eef2ef);
  --hqpm-brand: var(--dsw-alias-button-primary-fill, #2c5e44);
  --hqpm-brand-hover: var(--dsw-alias-button-primary-hover, #234c37);
  --hqpm-on-brand: var(--dsw-alias-label-primary-foreground, #ffffff);
  --hqpm-brand-soft: var(--dsw-alias-state-business-tertiary, #eaf2ee);
  --hqpm-hover: color-mix(in srgb, var(--hqpm-brand) 7%, var(--hqpm-surface));
  --hqpm-soft: color-mix(in srgb, var(--hqpm-text) 5%, var(--hqpm-surface));
  --hqpm-tab-active: color-mix(in srgb, var(--hqpm-brand) 16%, var(--hqpm-surface));
  --hqpm-icon-bg: #eef4ff;
  --hqpm-icon-border: #dce7fe;
  --hqpm-icon-fg: #3b82f6;
  --hqpm-warning: #b4690e;
  --hqpm-warning-bg: #fef3e2;
  --hqpm-warning-border: #f5d6a3;
  --hqpm-danger: var(--dsw-alias-state-error-primary, #dc2626);
  --hqpm-danger-bg: color-mix(in srgb, var(--hqpm-danger) 9%, transparent);
  --hqpm-danger-border: color-mix(in srgb, var(--hqpm-danger) 28%, transparent);
  --hqpm-shadow: 0 18px 50px rgba(24, 40, 30, 0.18);
  --hqpm-toast-bg: #1f2922;
  --hqpm-toast-text: #ffffff;
  --hqpm-toast-icon: #6fcf97;

  display: flex;
  flex: 1;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
  padding-top: var(--dsh-frame-top-clearance, 0px);
  background: var(--hqpm-bg);
  color: var(--hqpm-text);
  font-family: var(--dsw-font-sans, system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif);
  font-size: 13px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}
.hqpm-page *,
.hqpm-page *::before,
.hqpm-page *::after {
  box-sizing: border-box;
}
body[data-ds-dark-theme] .hqpm-page {
  --hqpm-icon-bg: #1b2a3d;
  --hqpm-icon-border: #2a3f5a;
  --hqpm-icon-fg: #7cb0ff;
  --hqpm-warning: #f0b45c;
  --hqpm-warning-bg: color-mix(in srgb, #f0b45c 14%, var(--hqpm-surface));
  --hqpm-warning-border: color-mix(in srgb, #f0b45c 34%, transparent);
  --hqpm-danger: #f28a8a;
  --hqpm-shadow: 0 18px 50px rgba(0, 0, 0, 0.45);
  --hqpm-toast-bg: #f4edde;
  --hqpm-toast-text: #1f2922;
  --hqpm-toast-icon: #2c7a54;
}

.hqpm-page button:focus-visible,
.hqpm-page a:focus-visible,
.hqpm-page summary:focus-visible {
  outline: 2px solid var(--hqpm-brand);
  outline-offset: 2px;
}
.hqpm-page button {
  font-family: inherit;
}
.hqpm-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
}
.hqpm-muted { color: var(--hqpm-text-2); }
.hqpm-spin { animation: hqpm-spin 0.9s linear infinite; }
@keyframes hqpm-spin { to { transform: rotate(360deg); } }

/* ── Shell: header, scroll container, banner alerts ─────────────────────── */

.hqpm-header {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 56px;
  padding: 0 24px;
  border-bottom: 1px solid var(--hqpm-border-soft);
  background: var(--hqpm-bg);
}
.hqpm-header__left {
  display: flex;
  align-items: center;
  gap: 24px;
  min-width: 0;
}
.hqpm-header__actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: none;
}
.hqpm-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 4px;
  border-radius: 10px;
  background: var(--hqpm-soft);
}
.hqpm-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 14px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--hqpm-text-2);
  font: inherit;
  font-weight: 500;
  line-height: 1.5;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
}
.hqpm-tab:hover { color: var(--hqpm-text); }
.hqpm-tab--active {
  background: var(--hqpm-tab-active);
  color: var(--hqpm-text);
  box-shadow: 0 1px 2px rgba(24, 36, 28, 0.08);
}
.hqpm-tab__count {
  color: var(--hqpm-text-3);
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.hqpm-source {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  color: var(--hqpm-text-3);
  font-size: 12px;
  text-decoration: none;
  transition: color 0.15s ease;
}
.hqpm-source:hover { color: var(--hqpm-brand); }
.hqpm-source__url {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hqpm-source__auth {
  margin-left: 4px;
  padding-left: 8px;
  border-left: 1px solid var(--hqpm-border);
  color: var(--hqpm-warning);
  white-space: nowrap;
}

.hqpm-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 24px 24px 36px;
}
.hqpm-shell {
  width: 100%;
  max-width: 920px;
  margin: 0 auto;
}
@media (min-width: 1280px) {
  .hqpm-header { padding-inline: 40px; }
  .hqpm-scroll { padding: 24px 40px 40px; }
}

.hqpm-alert {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 14px;
  padding: 10px 12px;
  border: 1px solid transparent;
  border-radius: 10px;
  font-size: 13px;
  line-height: 1.5;
}
.hqpm-alert__icon { flex: none; margin-top: 2px; }
.hqpm-alert__body { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.hqpm-alert__close {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin: -2px -2px 0 0;
  padding: 2px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  opacity: 0.7;
  cursor: pointer;
}
.hqpm-alert__close:hover { opacity: 1; }
.hqpm-alert--error {
  color: var(--hqpm-danger);
  background: var(--hqpm-danger-bg);
  border-color: var(--hqpm-danger-border);
}
.hqpm-alert--warning {
  color: var(--hqpm-warning);
  background: var(--hqpm-warning-bg);
  border-color: var(--hqpm-warning-border);
}

/* ── Controls ───────────────────────────────────────────────────────────── */

.hqpm-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 13px;
  border: 1px solid transparent;
  border-radius: 9px;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.25;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, opacity 0.15s ease;
}
.hqpm-btn:disabled { opacity: 0.5; cursor: default; }
.hqpm-btn--sm { padding: 5px 11px; border-radius: 8px; font-size: 12px; }
.hqpm-btn--xs { padding: 3px 9px; border-radius: 7px; font-size: 11.5px; }
.hqpm-btn--ghost {
  border-color: var(--hqpm-border-2);
  background: var(--hqpm-surface);
  color: var(--hqpm-text);
}
.hqpm-btn--ghost:hover:not(:disabled) { background: var(--hqpm-hover); }
.hqpm-btn--primary {
  border-color: var(--hqpm-brand);
  background: var(--hqpm-brand);
  color: var(--hqpm-on-brand);
  box-shadow: 0 1px 2px rgba(24, 36, 28, 0.10);
}
.hqpm-btn--primary:hover:not(:disabled) {
  border-color: var(--hqpm-brand-hover);
  background: var(--hqpm-brand-hover);
}
.hqpm-btn--outline {
  border-color: var(--hqpm-border-2);
  background: var(--hqpm-surface);
  color: var(--hqpm-text);
}
.hqpm-btn--outline:hover:not(:disabled) {
  border-color: var(--hqpm-brand);
  background: var(--hqpm-brand);
  color: var(--hqpm-on-brand);
}
.hqpm-btn--accent { color: var(--hqpm-brand); }
.hqpm-btn--accent:hover:not(:disabled) { color: var(--hqpm-on-brand); }
.hqpm-btn--muted {
  border-color: var(--hqpm-border-soft);
  background: var(--hqpm-soft);
  color: var(--hqpm-text-3);
}
.hqpm-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--hqpm-text-2);
  cursor: pointer;
}
.hqpm-icon-btn:hover:not(:disabled) { background: var(--hqpm-soft); color: var(--hqpm-text); }
.hqpm-icon-btn:disabled { opacity: 0.45; cursor: default; }

.hqpm-glyph {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 40px;
  height: 40px;
  border: 1px solid var(--hqpm-icon-border);
  border-radius: 10px;
  background: var(--hqpm-icon-bg);
  color: var(--hqpm-icon-fg);
}
.hqpm-glyph--lg { width: 48px; height: 48px; border-radius: 12px; }
.hqpm-glyph svg { display: block; }

.hqpm-switch {
  position: relative;
  flex: none;
  width: 40px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: color-mix(in srgb, var(--hqpm-text) 18%, var(--hqpm-surface));
  cursor: pointer;
  transition: background-color 0.2s ease, opacity 0.15s ease;
}
.hqpm-switch[aria-checked="true"] { background: var(--hqpm-brand); }
.hqpm-switch:disabled { opacity: 0.5; cursor: default; }
.hqpm-switch__knob {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(16, 24, 20, 0.28);
  transition: transform 0.2s ease, background-color 0.2s ease;
}
.hqpm-switch[aria-checked="true"] .hqpm-switch__knob {
  transform: translateX(18px);
  background: var(--hqpm-on-brand);
}

/* ── Tags ──────────────────────────────────────────────────────────────── */

.hqpm-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1.5px 6px;
  border: 1px solid transparent;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
}
.hqpm-tag--mono {
  background: var(--hqpm-soft);
  color: var(--hqpm-text-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-weight: 400;
}
.hqpm-tag--bundled,
.hqpm-tag--approved {
  background: var(--hqpm-brand-soft);
  color: var(--hqpm-brand);
}
.hqpm-tag--state {
  background: var(--hqpm-brand-soft);
  color: var(--hqpm-brand);
}
.hqpm-tag--category {
  background: var(--hqpm-soft);
  color: var(--hqpm-text-2);
  font-weight: 400;
}
.hqpm-tag--submitted,
.hqpm-tag--under_review {
  background: var(--hqpm-warning-bg);
  border-color: var(--hqpm-warning-border);
  color: var(--hqpm-warning);
}
.hqpm-tag--rejected {
  background: var(--hqpm-danger-bg);
  border-color: var(--hqpm-danger-border);
  color: var(--hqpm-danger);
}
.hqpm-tag--withdrawn {
  background: var(--hqpm-soft);
  color: var(--hqpm-text-3);
}

/* ── Installed / Discover lists ────────────────────────────────────────── */

.hqpm-section-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}
.hqpm-section-title {
  margin: 0;
  color: var(--hqpm-text);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
}
.hqpm-search {
  position: relative;
  display: block;
  width: 260px;
  max-width: 100%;
}
.hqpm-search--wide { width: 100%; margin-bottom: 16px; }
.hqpm-search__icon {
  position: absolute;
  left: 12px;
  top: 50%;
  transform: translateY(-50%);
  display: inline-flex;
  color: var(--hqpm-text-3);
  pointer-events: none;
}
.hqpm-input {
  display: block;
  width: 100%;
  padding: 7px 12px 7px 32px;
  border: 1px solid var(--hqpm-border-2);
  border-radius: 9px;
  background: var(--hqpm-surface);
  color: var(--hqpm-text);
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.hqpm-input::placeholder { color: var(--hqpm-text-3); }
.hqpm-input:focus {
  border-color: var(--hqpm-brand);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--hqpm-brand) 16%, transparent);
}
.hqpm-input--lg {
  padding: 10px 14px 10px 40px;
  border-radius: 12px;
  box-shadow: 0 1px 2px rgba(24, 36, 28, 0.05);
  font-size: 13px;
}
.hqpm-input--lg:focus { box-shadow: 0 0 0 3px color-mix(in srgb, var(--hqpm-brand) 16%, transparent); }
.hqpm-search--wide .hqpm-search__icon { left: 14px; }

.hqpm-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 24px;
}
.hqpm-pill {
  padding: 4px 12px;
  border: 1px solid var(--hqpm-border);
  border-radius: 999px;
  background: var(--hqpm-surface);
  color: var(--hqpm-text-2);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.5;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.hqpm-pill:hover { background: var(--hqpm-hover); }
.hqpm-pill--active {
  border-color: var(--hqpm-brand);
  background: var(--hqpm-brand);
  color: var(--hqpm-on-brand);
}
.hqpm-pill--active:hover { background: var(--hqpm-brand-hover); border-color: var(--hqpm-brand-hover); }

.hqpm-list-card {
  overflow: hidden;
  border: 1px solid var(--hqpm-border);
  border-radius: 12px;
  background: var(--hqpm-surface);
}
.hqpm-list { margin: 0; padding: 0; list-style: none; }
.hqpm-list > li + li { border-top: 1px solid var(--hqpm-border-soft); }
.hqpm-empty {
  margin: 0;
  padding: 48px 24px;
  color: var(--hqpm-text-2);
  font-size: 13px;
  text-align: center;
}

.hqpm-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 20px;
  transition: background-color 0.15s ease;
}
.hqpm-row:hover { background: var(--hqpm-hover); }
.hqpm-row__main {
  display: flex;
  flex: 1;
  align-items: flex-start;
  gap: 14px;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.hqpm-row__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.hqpm-row__headline {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.hqpm-row__title {
  color: var(--hqpm-text);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.45;
  transition: color 0.15s ease;
}
.hqpm-row__main:hover .hqpm-row__title { color: var(--hqpm-brand); }
.hqpm-row__desc {
  overflow: hidden;
  color: var(--hqpm-text-2);
  font-size: 13px;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hqpm-row__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-top: 2px;
  color: var(--hqpm-text-3);
  font-size: 11px;
  line-height: 1.4;
}
.hqpm-row__meta .hqpm-mono { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hqpm-row__dot { color: var(--hqpm-text-3); }
.hqpm-row__actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 12px;
}
.hqpm-row__share-group {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.hqpm-row__reason {
  max-width: 180px;
  overflow: hidden;
  color: var(--hqpm-text-3);
  font-size: 11px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@media (hover: hover) {
  .hqpm-row__share-group { opacity: 0; transition: opacity 0.15s ease; }
  .hqpm-row:hover .hqpm-row__share-group,
  .hqpm-row:focus-within .hqpm-row__share-group { opacity: 1; }
}

/* ── Detail view ───────────────────────────────────────────────────────── */

.hqpm-detail__top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 18px;
}
.hqpm-detail__card {
  padding: 24px;
  border: 1px solid var(--hqpm-border);
  border-radius: 12px;
  background: var(--hqpm-surface);
}
.hqpm-detail__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}
.hqpm-detail__identity {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  min-width: 0;
}
.hqpm-detail__titles { min-width: 0; }
.hqpm-detail__title {
  margin: 0;
  color: var(--hqpm-text);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.3;
}
.hqpm-detail__pkg {
  margin: 2px 0 0;
  color: var(--hqpm-text-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.hqpm-detail__desc {
  margin: 12px 0 0;
  color: var(--hqpm-text-2);
  font-size: 14px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.hqpm-detail__actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 12px;
}
.hqpm-detail__toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-right: 12px;
  border-right: 1px solid var(--hqpm-border-soft);
}
.hqpm-detail__toggle-label {
  color: var(--hqpm-text-2);
  font-size: 12px;
  white-space: nowrap;
}
.hqpm-detail__banner {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 20px;
  padding: 10px 14px;
  border-radius: 9px;
  background: var(--hqpm-soft);
  color: var(--hqpm-text-2);
  font-size: 12px;
  line-height: 1.5;
}
.hqpm-detail__banner--warning {
  background: var(--hqpm-warning-bg);
  color: var(--hqpm-warning);
}
.hqpm-detail__banner-icon { flex: none; margin-top: 1px; color: var(--hqpm-brand); }
.hqpm-detail__banner--warning .hqpm-detail__banner-icon { color: var(--hqpm-warning); }

.hqpm-section { margin-top: 28px; }
.hqpm-section__title {
  margin: 0 0 10px;
  color: var(--hqpm-text);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
}
.hqpm-dashed {
  padding: 16px;
  border: 1px dashed var(--hqpm-border-2);
  border-radius: 10px;
  color: var(--hqpm-text-2);
  font-size: 13px;
  line-height: 1.55;
}
.hqpm-versions {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.hqpm-version {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 16px;
  border: 1px solid var(--hqpm-border-soft);
  border-radius: 9px;
}
.hqpm-version__main {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.hqpm-version__num {
  color: var(--hqpm-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 13px;
  font-weight: 600;
}
.hqpm-version__side {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
}
.hqpm-version__compat {
  color: var(--hqpm-text-3);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
}
.hqpm-version__date {
  color: var(--hqpm-text-3);
  font-size: 12px;
  white-space: nowrap;
}
.hqpm-review {
  padding: 16px;
  border: 1px solid var(--hqpm-border);
  border-radius: 10px;
  background: var(--hqpm-bg);
}
.hqpm-review__head {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--hqpm-text);
  font-size: 13px;
  font-weight: 500;
}
.hqpm-review__icon { flex: none; color: var(--hqpm-warning); }
.hqpm-review__date {
  margin: 6px 0 0;
  color: var(--hqpm-text-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
}
.hqpm-review__rejection {
  margin: 8px 0 0;
  color: var(--hqpm-danger);
  font-size: 12px;
  overflow-wrap: anywhere;
}

/* ── Share dialog ──────────────────────────────────────────────────────── */

.hqpm-scrim {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(24, 36, 28, 0.35);
  -webkit-backdrop-filter: blur(1px);
  backdrop-filter: blur(1px);
}
body[data-ds-dark-theme] .hqpm-scrim { background: rgba(0, 0, 0, 0.55); }
.hqpm-dialog {
  display: flex;
  flex-direction: column;
  width: min(520px, 100%);
  max-height: min(88vh, 720px);
  overflow: hidden;
  border: 1px solid var(--hqpm-border-2);
  border-radius: 12px;
  background: var(--hqpm-surface);
  color: var(--hqpm-text);
  box-shadow: var(--hqpm-shadow);
}
.hqpm-dialog__header {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px 14px 20px;
  border-bottom: 1px solid var(--hqpm-border-soft);
}
.hqpm-dialog__title {
  margin: 0;
  color: var(--hqpm-text);
  font-size: 15px;
  font-weight: 600;
  line-height: 1.4;
}
.hqpm-dialog__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 20px;
}
.hqpm-dialog__footer {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 20px;
  border-top: 1px solid var(--hqpm-border-soft);
  background: var(--hqpm-bg);
}
.hqpm-share-meta {
  margin-bottom: 14px;
  color: var(--hqpm-text-2);
  font-size: 12px;
  line-height: 1.5;
}
.hqpm-share-meta__line {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  color: var(--hqpm-text);
  font-weight: 500;
  overflow-wrap: anywhere;
}
.hqpm-share-meta__icon { flex: none; margin-top: 2px; color: var(--hqpm-brand); }
.hqpm-share-meta__digest {
  margin-top: 2px;
  color: var(--hqpm-text-3);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  overflow-wrap: anywhere;
}
.hqpm-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 14px;
}
.hqpm-field__label {
  color: var(--hqpm-text);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
}
.hqpm-filebox {
  max-height: 150px;
  overflow-y: auto;
  padding: 10px 12px;
  border: 1px solid var(--hqpm-border);
  border-radius: 9px;
  background: var(--hqpm-bg);
  color: var(--hqpm-text-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.65;
}
.hqpm-filebox--excluded { max-height: 120px; margin-top: 6px; }
.hqpm-fileline {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}
.hqpm-fileline svg { flex: none; margin-top: 3px; color: var(--hqpm-text-3); }
.hqpm-fileline span { min-width: 0; overflow-wrap: anywhere; }
.hqpm-details { margin-top: 10px; color: var(--hqpm-text-2); font-size: 12px; }
.hqpm-details summary {
  width: fit-content;
  color: var(--hqpm-text-2);
  cursor: pointer;
}
.hqpm-details summary:hover { color: var(--hqpm-text); }
.hqpm-warnings {
  margin: 10px 0 0;
  padding-inline-start: 18px;
  color: var(--hqpm-warning);
  font-size: 12px;
  line-height: 1.5;
}
.hqpm-select,
.hqpm-textarea {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--hqpm-border-2);
  border-radius: 9px;
  background: var(--hqpm-surface);
  color: var(--hqpm-text);
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.hqpm-select:focus,
.hqpm-textarea:focus {
  border-color: var(--hqpm-brand);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--hqpm-brand) 16%, transparent);
}
.hqpm-textarea { resize: vertical; min-height: 76px; }
.hqpm-textarea::placeholder { color: var(--hqpm-text-3); }
.hqpm-select:disabled,
.hqpm-textarea:disabled { opacity: 0.6; cursor: default; }

/* ── Toast ─────────────────────────────────────────────────────────────── */

.hqpm-toast {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 1100;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: min(420px, calc(100vw - 40px));
  padding: 10px 16px;
  border-radius: 9px;
  background: var(--hqpm-toast-bg);
  color: var(--hqpm-toast-text);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.45;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.24);
  animation: hqpm-toast-in 0.18s ease-out;
}
.hqpm-toast__icon { flex: none; color: var(--hqpm-toast-icon); }
@keyframes hqpm-toast-in {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: translateY(0); }
}

/* ── Add plugin dialog ─────────────────────────────────────────────────── */

.hqpm-spinner {
  display: inline-block;
  flex: none;
  width: 13px;
  height: 13px;
  border: 1.5px solid color-mix(in srgb, currentColor 30%, transparent);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: hqpm-spin 0.8s linear infinite;
}
.hqpm-add-dialog { width: min(560px, 100%); }
.hqpm-add { display: flex; flex-direction: column; min-width: 0; }
.hqpm-add__desc {
  margin: 0 0 4px;
  color: var(--hqpm-text-2);
  font-size: 12.5px;
  line-height: 1.55;
}
.hqpm-add__error {
  margin: 0;
  color: var(--hqpm-danger);
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.hqpm-add__hint {
  margin: 0;
  color: var(--hqpm-text-3);
  font-size: 11.5px;
  line-height: 1.5;
}
.hqpm-add__options {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 14px;
  margin-top: 10px;
}
.hqpm-add__guide-toggle {
  padding: 0;
  border: 0;
  background: none;
  color: var(--hqpm-text-2);
  font: inherit;
  font-size: 12px;
  line-height: 1.5;
  text-decoration: underline;
  text-decoration-color: var(--hqpm-border-2);
  text-underline-offset: 2px;
  cursor: pointer;
}
.hqpm-add__guide-toggle:hover:not(:disabled) { color: var(--hqpm-text); }
.hqpm-add__guide-toggle:disabled { opacity: 0.5; cursor: default; }
.hqpm-add__registry {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--hqpm-text-3);
  font-size: 12px;
}
.hqpm-add__registry .hqpm-select--inline { width: auto; max-width: 220px; }
.hqpm-select--inline { padding: 3px 8px; border-radius: 7px; font-size: 12px; }
.hqpm-add__custom {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 8px;
}
.hqpm-add__guide {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-top: 10px;
  padding: 11px 12px;
  border: 1px solid var(--hqpm-border-soft);
  border-radius: 9px;
  background: var(--hqpm-bg);
}
.hqpm-add__guide-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.hqpm-add__guide-title {
  color: var(--hqpm-text);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
}
.hqpm-add__guide-example {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  color: var(--hqpm-text-2);
  font-size: 11.5px;
  line-height: 1.5;
}
.hqpm-add__guide-example code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--hqpm-soft);
  color: var(--hqpm-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  font-size: 11px;
}
.hqpm-add__safety {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin-top: 16px;
  padding: 10px 12px;
  border-radius: 9px;
  background: var(--hqpm-soft);
  color: var(--hqpm-text-2);
  font-size: 11.5px;
  line-height: 1.55;
}
.hqpm-add__safety > span {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.hqpm-add__safety-icon { flex: none; margin-top: 1px; color: var(--hqpm-text-3); }

.hqpm-add__subject {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--hqpm-border);
  border-radius: 10px;
  background: var(--hqpm-bg);
}
.hqpm-add__subject-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 36px;
  height: 36px;
  border: 1px solid var(--hqpm-icon-border);
  border-radius: 9px;
  background: var(--hqpm-icon-bg);
  color: var(--hqpm-icon-fg);
}
.hqpm-add__subject-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.hqpm-add__subject-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.hqpm-add__subject-name {
  color: var(--hqpm-text);
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.hqpm-add__subject-desc {
  margin: 0;
  color: var(--hqpm-text-2);
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.hqpm-add__subject-spec {
  display: block;
  color: var(--hqpm-text-3);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  font-size: 11px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.hqpm-add__outcome {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  margin: 0 0 14px;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.hqpm-add__outcome svg { flex: none; margin-top: 1px; }
.hqpm-add__outcome--done { color: var(--hqpm-brand); }
.hqpm-add__outcome--failed { color: var(--hqpm-danger); }
.hqpm-add__note {
  margin: 12px 0 0;
  color: var(--hqpm-text-2);
  font-size: 12px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.hqpm-add__note--warning { color: var(--hqpm-warning); }
.hqpm-add__approval {
  margin-top: 12px;
  padding: 12px 14px;
  border: 1px solid var(--hqpm-warning-border);
  border-radius: 9px;
  background: var(--hqpm-warning-bg);
}
.hqpm-add__approval-title {
  margin: 0;
  color: var(--hqpm-warning);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
}
.hqpm-add__approval-list {
  margin: 8px 0 0;
  padding-inline-start: 18px;
  color: var(--hqpm-text);
  font-size: 12px;
  line-height: 1.6;
}
.hqpm-add__output {
  max-height: 180px;
  overflow: auto;
  margin: 8px 0 0;
  padding: 10px 12px;
  border: 1px solid var(--hqpm-border);
  border-radius: 9px;
  background: var(--hqpm-bg);
  color: var(--hqpm-text-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  font-size: 11px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

/* ── Sidebar panel icon ────────────────────────────────────────────────── */

.hqpm-nav-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 0;
}
.hqpm-nav-icon svg { display: block; }

/* ── Narrow layouts ────────────────────────────────────────────────────── */

@media (max-width: 900px) {
  .hqpm-source { display: none; }
  .hqpm-row__reason { display: none; }
}
@media (max-width: 720px) {
  .hqpm-header { padding-inline: 16px; gap: 10px; }
  .hqpm-scroll { padding: 18px 16px 28px; }
  .hqpm-row { align-items: flex-start; padding: 12px 14px; gap: 10px; }
  .hqpm-row__actions { gap: 8px; }
  .hqpm-row__desc { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .hqpm-detail__card { padding: 18px 16px; }
  .hqpm-detail__head { flex-direction: column; }
  .hqpm-detail__actions { width: 100%; flex-wrap: wrap; }
  .hqpm-version { align-items: flex-start; flex-direction: column; gap: 8px; }
  .hqpm-version__side { justify-content: flex-start; }
  .hqpm-dialog__footer { padding: 12px 16px; }
  .hqpm-dialog__body { padding: 14px 16px; }
}
@media (max-width: 520px) {
  .hqpm-header { flex-wrap: wrap; padding-block: 8px; }
  .hqpm-header__left { flex: 1 1 auto; }
  .hqpm-header__actions { flex: 1 1 auto; justify-content: flex-end; }
  .hqpm-tab { padding-inline: 10px; }
  .hqpm-section-head { align-items: stretch; }
  .hqpm-search { width: 100%; }
  .hqpm-row__main { gap: 10px; }
  .hqpm-glyph { width: 36px; height: 36px; border-radius: 9px; }
  .hqpm-row__actions { flex-wrap: wrap; justify-content: flex-end; }
  .hqpm-detail__title { font-size: 18px; }
}

@media (prefers-reduced-motion: reduce) {
  .hqpm-page *,
  .hqpm-page *::before,
  .hqpm-page *::after { animation-duration: 0.001ms !important; transition-duration: 0.001ms !important; }
  .hqpm-spinner { animation: none; }
}

/* ═══════════════════════════════════════════════════════════════════════
   V2 workspace: header + tabs, cards, share form, submissions, modal
   ═══════════════════════════════════════════════════════════════════════ */

.hqpm-masthead {
  flex: none;
  padding-inline: 24px;
  background: var(--hqpm-surface);
  border-bottom: 1px solid var(--hqpm-border);
}
.hqpm-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
  max-width: 1152px;
  margin: 0 auto;
  padding: 16px 0 12px;
  background: transparent;
}
.hqpm-hero {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}
.hqpm-hero__mark {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--hqpm-brand) 18%, transparent);
  background: var(--hqpm-brand-soft);
  color: var(--hqpm-brand);
}
.hqpm-hero__text { min-width: 0; }
.hqpm-hero__title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.hqpm-hero__title {
  margin: 0;
  color: var(--hqpm-text);
  font-size: 18px;
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: -0.01em;
}
.hqpm-brand-badge {
  flex: none;
  padding: 1.5px 7px;
  border: 1px solid color-mix(in srgb, var(--hqpm-brand) 22%, transparent);
  border-radius: 999px;
  background: var(--hqpm-brand-soft);
  color: var(--hqpm-brand);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
}
.hqpm-hero__subtitle {
  margin: 1px 0 0;
  color: var(--hqpm-text-2);
  font-size: 12px;
  line-height: 1.45;
}
.hqpm-topbar__actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
}
.hqpm-tabbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  max-width: 1152px;
  margin: 0 auto;
  padding: 2px 0 0;
  border-top: 1px solid var(--hqpm-border-soft);
  border-bottom: 0;
  background: transparent;
  min-width: 0;
}
.hqpm-tabs--line {
  padding: 0;
  gap: 16px;
  border-radius: 0;
  background: transparent;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}
.hqpm-tabs--line::-webkit-scrollbar { display: none; }
.hqpm-tabs--line .hqpm-tab {
  padding: 8px 4px 10px;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  background: transparent;
  color: var(--hqpm-text-2);
  font-size: 13.5px;
  font-weight: 500;
  white-space: nowrap;
}
.hqpm-tabs--line .hqpm-tab:hover {
  color: var(--hqpm-text);
  background: transparent;
}
.hqpm-tabs--line .hqpm-tab--active {
  color: var(--hqpm-brand);
  border-bottom-color: var(--hqpm-brand);
  background: transparent;
  font-weight: 600;
}
.hqpm-tab__upd {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border: 1px solid var(--hqpm-warning-border);
  border-radius: 999px;
  background: var(--hqpm-warning-bg);
  color: var(--hqpm-warning);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
}
.hqpm-check-updates {
  flex: none;
  border: 1px solid var(--hqpm-border);
  border-radius: 7px;
  padding: 4px 10px;
  background: var(--hqpm-surface);
  font-size: 12px;
}
.hqpm-shell--wide { max-width: 1152px; }

/* ── Discover filters ──────────────────────────────────────────────────── */

.hqpm-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 14px;
  margin-bottom: 16px;
}
.hqpm-segmented {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 9px;
  background: var(--hqpm-soft);
}
.hqpm-segment {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 11px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--hqpm-text-2);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.hqpm-segment:hover { color: var(--hqpm-text); }
.hqpm-segment--active {
  background: var(--hqpm-surface);
  color: var(--hqpm-brand);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(24, 36, 28, 0.10);
}
.hqpm-filters .hqpm-pills { margin-bottom: 0; }
.hqpm-more {
  display: flex;
  justify-content: center;
  margin-top: 18px;
}

/* ── Cards ─────────────────────────────────────────────────────────────── */

.hqpm-grid {
  display: grid;
  gap: 14px;
}
.hqpm-grid--cards {
  grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
}
.hqpm-grid--installed {
  grid-template-columns: repeat(auto-fill, minmax(330px, 1fr));
}
.hqpm-card {
  display: flex;
  flex-direction: column;
  gap: 9px;
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--hqpm-border);
  border-radius: 12px;
  background: var(--hqpm-surface);
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.hqpm-card:hover {
  border-color: color-mix(in srgb, var(--hqpm-brand) 34%, var(--hqpm-border));
  box-shadow: 0 3px 14px rgba(24, 36, 28, 0.07);
}
.hqpm-card__main {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 9px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.hqpm-card__top {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}
.hqpm-type-icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border: 1px solid transparent;
  border-radius: 9px;
}
.hqpm-type-icon--plugin {
  background: var(--hqpm-icon-bg);
  border-color: var(--hqpm-icon-border);
  color: var(--hqpm-icon-fg);
}
.hqpm-type-icon--skill {
  background: #e8faf1;
  border-color: #c9f0dd;
  color: #0f9d63;
}
body[data-ds-dark-theme] .hqpm-type-icon--skill {
  background: #102e22;
  border-color: #1c4a36;
  color: #5fd39b;
}
.hqpm-type-icon--sm {
  width: 26px;
  height: 26px;
  border-radius: 7px;
}
.hqpm-card__heading {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.hqpm-card__name {
  color: var(--hqpm-text);
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.hqpm-card__by {
  color: var(--hqpm-text-3);
  font-size: 11.5px;
  line-height: 1.45;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hqpm-card__desc {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  color: var(--hqpm-text-2);
  font-size: 12.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.hqpm-card__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: auto;
}
.hqpm-chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--hqpm-soft);
  color: var(--hqpm-text-2);
  font-size: 10.5px;
  line-height: 1.55;
  white-space: nowrap;
}
.hqpm-chip--accent {
  background: var(--hqpm-warning-bg);
  border-color: var(--hqpm-warning-border);
  color: var(--hqpm-warning);
  font-weight: 500;
}
.hqpm-card__footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px solid var(--hqpm-border-soft);
}
.hqpm-card:not(.hqpm-card--installed) .hqpm-card__footer { justify-content: flex-end; }

.hqpm-installed__title {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.hqpm-installed__name {
  color: var(--hqpm-text);
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.hqpm-installed__name--link {
  padding: 0;
  border: 0;
  background: transparent;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}
.hqpm-installed__name--link:hover {
  color: var(--hqpm-brand);
  text-decoration: underline;
}
.hqpm-installed__badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.hqpm-installed__result {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.hqpm-installed__result svg { flex: none; margin-top: 2px; }
.hqpm-installed__result--ok { color: var(--hqpm-brand); }
.hqpm-installed__result--error { color: var(--hqpm-danger); }
.hqpm-upToDate {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--hqpm-brand);
  font-size: 12px;
}
.hqpm-btn--danger { color: var(--hqpm-danger); }
.hqpm-btn--danger:hover:not(:disabled) {
  border-color: var(--hqpm-danger-border);
  background: var(--hqpm-danger-bg);
  color: var(--hqpm-danger);
}

.hqpm-status {
  display: inline-flex;
  align-items: center;
  padding: 1.5px 8px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
}
.hqpm-status--submitted,
.hqpm-status--under_review,
.hqpm-status--pending {
  background: var(--hqpm-warning-bg);
  border-color: var(--hqpm-warning-border);
  color: var(--hqpm-warning);
}
.hqpm-status--approved {
  background: var(--hqpm-brand-soft);
  border-color: color-mix(in srgb, var(--hqpm-brand) 24%, transparent);
  color: var(--hqpm-brand);
}
.hqpm-status--rejected {
  background: var(--hqpm-danger-bg);
  border-color: var(--hqpm-danger-border);
  color: var(--hqpm-danger);
}
.hqpm-status--withdrawn {
  background: var(--hqpm-soft);
  border-color: var(--hqpm-border-soft);
  color: var(--hqpm-text-3);
}

.hqpm-trackbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
  padding: 10px 14px;
  border: 1px solid var(--hqpm-border);
  border-radius: 10px;
  background: var(--hqpm-surface);
}
.hqpm-trackbar__info {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  color: var(--hqpm-text-2);
  font-size: 12px;
  line-height: 1.45;
}
.hqpm-trackbar__info svg { flex: none; color: var(--hqpm-brand); }

/* ── Panels, share form, preview ───────────────────────────────────────── */

.hqpm-panel {
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--hqpm-border);
  border-radius: 12px;
  background: var(--hqpm-surface);
}
.hqpm-panel__title {
  margin: 0 0 6px;
  color: var(--hqpm-text);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
}
.hqpm-panel__hint {
  margin: 0 0 12px;
  color: var(--hqpm-text-2);
  font-size: 12px;
  line-height: 1.5;
}
.hqpm-share-grid {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.hqpm-share-form .hqpm-field:first-child { margin-top: 0; }
.hqpm-field-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.hqpm-field__hint {
  color: var(--hqpm-text-3);
  font-size: 11.5px;
  line-height: 1.4;
}
.hqpm-field__hint--error { color: var(--hqpm-danger); }
.hqpm-share-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}
.hqpm-share-preview .hqpm-alert { margin-bottom: 0; }
.hqpm-preview-meta {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 12px;
  margin: 0 0 12px;
  font-size: 12px;
}
.hqpm-preview-meta dt {
  margin-bottom: 1px;
  color: var(--hqpm-text-3);
  font-size: 11px;
}
.hqpm-preview-meta dd {
  margin: 0;
  color: var(--hqpm-text);
  font-weight: 500;
  overflow-wrap: anywhere;
}
.hqpm-preview-meta__digest { grid-column: 1 / -1; }
.hqpm-preview-meta__digest dd {
  color: var(--hqpm-text-2);
  font-size: 10.5px;
  font-weight: 400;
  word-break: break-all;
}
.hqpm-tree {
  max-height: 240px;
  overflow: auto;
  padding: 10px 12px;
  border: 1px solid var(--hqpm-border);
  border-radius: 10px;
  background: var(--hqpm-bg);
  font-size: 11.5px;
}
.hqpm-tree__root {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
  color: var(--hqpm-text);
  font-weight: 600;
}
.hqpm-tree__root svg { flex: none; color: var(--hqpm-brand); }
.hqpm-tree__list {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin: 0;
  padding: 0 0 0 12px;
  border-left: 1px dashed var(--hqpm-border-2);
  list-style: none;
}
.hqpm-tree__item {
  color: var(--hqpm-text-2);
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.hqpm-tree__item--injected {
  color: var(--hqpm-brand);
  font-weight: 600;
}
.hqpm-json {
  max-height: 180px;
  margin: 0;
  overflow: auto;
  padding: 10px 12px;
  border: 1px solid var(--hqpm-border);
  border-radius: 9px;
  background: var(--hqpm-bg);
  color: var(--hqpm-text-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10.5px;
  line-height: 1.55;
  white-space: pre;
}

/* ── My Submissions ────────────────────────────────────────────────────── */

.hqpm-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.hqpm-pending-section { margin-bottom: 18px; }
.hqpm-sub {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 14px 16px;
  border: 1px solid var(--hqpm-border);
  border-radius: 12px;
  background: var(--hqpm-surface);
}
.hqpm-sub__head {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  min-width: 0;
}
.hqpm-sub__title {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.hqpm-sub__name {
  color: var(--hqpm-text);
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.hqpm-sub__pkg {
  color: var(--hqpm-text-3);
  font-size: 11.5px;
  overflow-wrap: anywhere;
}
.hqpm-sub__desc {
  margin: 0;
  color: var(--hqpm-text-2);
  font-size: 12.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.hqpm-sub__meta {
  color: var(--hqpm-text-3);
  font-size: 11.5px;
  line-height: 1.45;
}
.hqpm-sub__ids {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  color: var(--hqpm-text-3);
  font-size: 10.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.hqpm-sub__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 2px;
}
.hqpm-reject {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 9px 11px;
  border: 1px solid var(--hqpm-danger-border);
  border-radius: 9px;
  background: var(--hqpm-danger-bg);
  color: var(--hqpm-danger);
  font-size: 12px;
  line-height: 1.5;
}
.hqpm-reject__title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
}
.hqpm-reject__title svg { flex: none; }
.hqpm-reject__line {
  margin: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.hqpm-pending__error {
  margin: 0;
  color: var(--hqpm-danger);
  font-size: 12px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.hqpm-empty-card {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 32px 16px;
  border: 1px dashed var(--hqpm-border-2);
  border-radius: 12px;
  background: var(--hqpm-surface);
  color: var(--hqpm-text-2);
  font-size: 13px;
}

/* ── Detail modal ──────────────────────────────────────────────────────── */

.hqpm-modal {
  display: flex;
  flex-direction: column;
  width: min(760px, 100%);
  max-height: min(88vh, 780px);
  overflow: hidden;
  border: 1px solid var(--hqpm-border-2);
  border-radius: 14px;
  background: var(--hqpm-surface);
  color: var(--hqpm-text);
  box-shadow: var(--hqpm-shadow);
}
.hqpm-modal__header {
  flex: none;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 16px 16px 14px 20px;
  border-bottom: 1px solid var(--hqpm-border-soft);
}
.hqpm-modal__titles {
  flex: 1;
  min-width: 0;
}
.hqpm-modal__title {
  margin: 0;
  color: var(--hqpm-text);
  font-size: 17px;
  font-weight: 700;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.hqpm-modal__meta {
  margin: 3px 0 0;
  color: var(--hqpm-text-2);
  font-size: 12px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.hqpm-modal__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 20px 20px;
}
.hqpm-modal__short {
  margin: 0 0 8px;
  color: var(--hqpm-text);
  font-size: 13.5px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.hqpm-modal__long {
  margin: 0 0 14px;
  color: var(--hqpm-text-2);
  font-size: 12.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.hqpm-versionbox {
  display: flex;
  flex-direction: column;
  gap: 9px;
  margin-bottom: 16px;
  padding: 12px 14px;
  border: 1px solid var(--hqpm-border);
  border-radius: 11px;
  background: var(--hqpm-bg);
}
.hqpm-versionbox .hqpm-alert { margin-bottom: 0; }
.hqpm-versionbox__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
}
.hqpm-versionbox__compat {
  margin: 0;
  color: var(--hqpm-text-2);
  font-size: 11.5px;
  line-height: 1.45;
}
.hqpm-versionbox__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.hqpm-history__list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.hqpm-history__row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--hqpm-border);
  border-radius: 10px;
  background: var(--hqpm-surface);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}
.hqpm-history__row:hover {
  border-color: color-mix(in srgb, var(--hqpm-brand) 36%, var(--hqpm-border));
}
.hqpm-history__row--active {
  border-color: var(--hqpm-brand);
  background: var(--hqpm-brand-soft);
}
.hqpm-history__line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.hqpm-history__version {
  color: var(--hqpm-text);
  font-size: 12px;
  font-weight: 600;
}
.hqpm-history__date {
  margin-left: auto;
  color: var(--hqpm-text-3);
  font-size: 11px;
}
.hqpm-history__notes {
  color: var(--hqpm-text-2);
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.hqpm-confirm__body {
  margin: 0;
  color: var(--hqpm-text);
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

/* ── Sidebar update badge + offline indicator ──────────────────────────── */

.hqpm-nav-icon { position: relative; }
.hqpm-nav-badge {
  position: absolute;
  top: -6px;
  right: -8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 15px;
  height: 15px;
  padding: 0 3px;
  border-radius: 999px;
  background: #d97706;
  color: #ffffff;
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
  box-shadow: 0 0 0 1.5px var(--dsw-alias-bg-layer-1, #ffffff);
  pointer-events: none;
}
.hqpm-offline {
  position: fixed;
  left: 16px;
  bottom: 16px;
  z-index: 900;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border: 1px solid var(--hqpm-warning-border);
  border-radius: 999px;
  background: var(--hqpm-warning-bg);
  color: var(--hqpm-warning);
  font-size: 11.5px;
  line-height: 1.4;
}

/* ── UX Enhancements: Installed sub-tabs, Share picker, Submissions, MD ── */

.hqpm-installed-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 12px;
  margin-bottom: 12px;
}
.hqpm-installed-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  flex: 1;
  justify-content: flex-end;
  min-width: 220px;
}
.hqpm-installed-search {
  width: min(260px, 100%);
}
.hqpm-installed-subtabs .hqpm-segment {
  gap: 6px;
}
.hqpm-installed__desc {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  margin: 0;
  color: var(--hqpm-text-2);
  font-size: 12px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.hqpm-installed__footer-left,
.hqpm-installed__footer-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.hqpm-installed__switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--hqpm-text-2);
  font-size: 11.5px;
}
.hqpm-installed__official {
  color: var(--hqpm-text-3);
  font-size: 11.5px;
}
.hqpm-switch--sm {
  width: 34px;
  height: 19px;
}
.hqpm-switch--sm .hqpm-switch__knob {
  top: 2.5px;
  left: 2.5px;
  width: 14px;
  height: 14px;
}
.hqpm-switch--sm[aria-checked="true"] .hqpm-switch__knob {
  transform: translateX(15px);
}
.hqpm-tab__upd--inline {
  margin-left: 2px;
}
.hqpm-btn--danger:hover:not(:disabled) {
  border-color: var(--hqpm-danger-border);
  background: var(--hqpm-danger-bg);
  color: var(--hqpm-danger);
}

.hqpm-picker {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.hqpm-picker__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.hqpm-picker__search {
  flex: 1;
  min-width: 180px;
}
.hqpm-picker__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 240px;
  overflow-y: auto;
  padding: 6px;
  border: 1px solid var(--hqpm-border);
  border-radius: 10px;
  background: var(--hqpm-bg);
}
.hqpm-picker__item {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: var(--hqpm-surface);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.14s ease, background-color 0.14s ease;
}
.hqpm-picker__item:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--hqpm-brand) 36%, var(--hqpm-border));
  background: var(--hqpm-hover);
}
.hqpm-picker__item--selected {
  border-color: var(--hqpm-brand);
  background: var(--hqpm-brand-soft);
}
.hqpm-picker__body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.hqpm-picker__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.hqpm-picker__name {
  color: var(--hqpm-text);
  font-size: 12.5px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.hqpm-picker__desc {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--hqpm-text-2);
  font-size: 11.5px;
}
.hqpm-picker__check {
  flex: none;
  color: var(--hqpm-brand);
  margin-top: 2px;
}
.hqpm-picker__unavailable {
  border: 1px solid var(--hqpm-border);
  border-radius: 9px;
  padding: 6px 10px;
  background: var(--hqpm-bg);
}
.hqpm-picker__unavailable > summary {
  cursor: pointer;
  color: var(--hqpm-text-2);
  font-size: 12px;
  font-weight: 500;
}
.hqpm-picker__unavail-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
  max-height: 160px;
  overflow-y: auto;
}
.hqpm-picker__unavail-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border-radius: 7px;
  background: var(--hqpm-surface);
  font-size: 11.5px;
}
.hqpm-picker__reason {
  color: var(--hqpm-text-3);
  font-size: 11px;
}
.hqpm-more-details {
  margin-top: 12px;
  border: 1px solid var(--hqpm-border);
  border-radius: 9px;
  padding: 8px 12px;
  background: var(--hqpm-bg);
}
.hqpm-more-details > summary {
  cursor: pointer;
  color: var(--hqpm-text-2);
  font-size: 12px;
  font-weight: 500;
}
.hqpm-more-details .hqpm-field:first-of-type { margin-top: 10px; }

.hqpm-copy-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.hqpm-copy-row .hqpm-mono {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hqpm-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  padding: 2px 6px;
  border: 1px solid var(--hqpm-border);
  border-radius: 5px;
  background: var(--hqpm-surface);
  color: var(--hqpm-text-2);
  font-size: 10.5px;
  cursor: pointer;
}
.hqpm-copy-btn:hover { color: var(--hqpm-brand); border-color: var(--hqpm-brand); }

.hqpm-sub-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  margin-bottom: 14px;
}
.hqpm-sub-toolbar .hqpm-search {
  flex: 1;
  min-width: 180px;
}
.hqpm-sub__details {
  border-top: 1px solid var(--hqpm-border-soft);
  padding-top: 6px;
}
.hqpm-sub__details > summary {
  cursor: pointer;
  color: var(--hqpm-text-2);
  font-size: 11.5px;
  font-weight: 500;
}
.hqpm-sub__details-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 8px;
}
.hqpm-review-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.hqpm-review-item {
  padding: 7px 10px;
  border: 1px solid var(--hqpm-border-soft);
  border-radius: 8px;
  background: var(--hqpm-bg);
  font-size: 11.5px;
}
.hqpm-review-item__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  color: var(--hqpm-text-2);
}
.hqpm-review-item__date { margin-left: auto; color: var(--hqpm-text-3); font-size: 10.5px; }
.hqpm-review-item__comment { margin: 4px 0 0; color: var(--hqpm-text); white-space: pre-wrap; }

.hqpm-status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.hqpm-alert--success {
  color: var(--hqpm-brand);
  background: var(--hqpm-brand-soft);
  border-color: color-mix(in srgb, var(--hqpm-brand) 30%, transparent);
}
.hqpm-markdown {
  margin: 0 0 14px;
  color: var(--hqpm-text-2);
  font-size: 12.5px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.hqpm-markdown h3, .hqpm-markdown h4 {
  margin: 10px 0 4px;
  color: var(--hqpm-text);
  font-size: 13px;
  font-weight: 600;
}
.hqpm-markdown p { margin: 0 0 6px; }
.hqpm-markdown ul { margin: 4px 0 8px; padding-left: 18px; }
.hqpm-markdown code {
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--hqpm-soft);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
}
.hqpm-markdown pre {
  margin: 6px 0 10px;
  padding: 9px 11px;
  overflow: auto;
  border: 1px solid var(--hqpm-border);
  border-radius: 8px;
  background: var(--hqpm-bg);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
}
.hqpm-markdown pre code { padding: 0; background: transparent; }
.hqpm-markdown a { color: var(--hqpm-brand); text-decoration: underline; }
.hqpm-btn--danger-solid {
  border-color: var(--hqpm-danger);
  background: var(--hqpm-danger);
  color: #ffffff;
}
.hqpm-btn--danger-solid:hover:not(:disabled) {
  filter: brightness(0.92);
}

@media (max-width: 980px) {
  .hqpm-share-grid { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 720px) {
  .hqpm-masthead { padding-inline: 16px; }
  .hqpm-topbar { padding: 14px 0 10px; flex-wrap: wrap; }

  .hqpm-tabbar { padding-inline: 0; }
  .hqpm-grid--installed { grid-template-columns: minmax(0, 1fr); }
  .hqpm-field-row { grid-template-columns: minmax(0, 1fr); }
  .hqpm-modal__header { padding: 14px 12px 12px 16px; }
  .hqpm-modal__body { padding: 14px 16px 18px; }
  .hqpm-brand-badge { display: none; }
}

/* ── Publish flow (prototype redesign) ─────────────────────────────────── */
.hqpm-publish {
  display: flex;
  flex-direction: column;
  gap: 0;
}
.hqpm-stepper {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 12px;
  margin: 0 0 24px;
  width: 100%;
  padding: 2px 0;
}
.hqpm-stepper__step {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--hqpm-surface);
  padding: 6px 12px;
  color: var(--hqpm-text-2);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}
button.hqpm-stepper__step { cursor: pointer; }
.hqpm-stepper__step--active {
  border-color: var(--hqpm-brand);
  background: var(--hqpm-brand);
  color: var(--hqpm-on-brand);
  box-shadow: 0 1px 3px rgba(24, 36, 28, 0.12);
}
.hqpm-stepper__step--done {
  border-color: transparent;
  background: var(--hqpm-brand-soft);
  color: var(--hqpm-brand);
}
.hqpm-stepper__num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 999px;
  background: color-mix(in srgb, currentColor 16%, transparent);
  color: inherit;
  font-size: 10px;
  font-weight: 600;
}
.hqpm-stepper__step--active .hqpm-stepper__num {
  background: color-mix(in srgb, #fff 22%, transparent);
  color: #fff;
}
.hqpm-stepper__line {
  flex: none;
  width: 32px;
  height: 1px;
  background: var(--hqpm-border-2);
}
.hqpm-publish-select {
  max-width: 768px;
  width: 100%;
  margin: 0;
  padding: 24px;
  border-radius: 16px;
  background: var(--hqpm-surface);
  border: 1px solid var(--hqpm-border);
  box-shadow: 0 1px 2px rgba(24, 36, 28, 0.04);
}
.hqpm-publish-head__title {
  margin: 0 0 2px;
  font-size: 16px;
  font-weight: 600;
  color: var(--hqpm-text);
}
.hqpm-publish-head__sub {
  margin: 0 0 18px;
  color: var(--hqpm-text-2);
  font-size: 13px;
  line-height: 1.5;
}
.hqpm-publish-select .hqpm-picker { border: 0; padding: 0; background: transparent; }
.hqpm-publish-select .hqpm-picker__list {
  max-height: none;
  overflow: visible;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  gap: 10px;
}
.hqpm-publish-counts {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 14px 0 10px;
  padding: 0 2px;
  color: var(--hqpm-text-2);
  font-size: 12px;
}
.hqpm-publish-excluded-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  background: transparent;
  padding: 2px 0;
  color: var(--hqpm-text-2);
  font-size: 12px;
  text-decoration: underline dotted;
  text-underline-offset: 2px;
  cursor: pointer;
}
.hqpm-publish-excluded-link:hover { color: var(--hqpm-brand); }
.hqpm-publish-select .hqpm-picker__item {
  align-items: flex-start;
  gap: 14px;
  width: 100%;
  border: 1px solid var(--hqpm-border);
  border-radius: 12px;
  padding: 14px;
  background: var(--hqpm-surface);
}
.hqpm-publish-select .hqpm-picker__item:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--hqpm-brand) 42%, var(--hqpm-border));
  background: var(--hqpm-hover);
}
.hqpm-publish-select .hqpm-picker__item--selected {
  border-color: var(--hqpm-brand);
  background: color-mix(in srgb, var(--hqpm-brand) 6%, var(--hqpm-surface));
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--hqpm-brand) 18%, transparent);
}
.hqpm-publish-select .hqpm-picker__item .hqpm-type-icon {
  width: 36px;
  height: 36px;
  border-radius: 10px;
}
.hqpm-publish-select .hqpm-picker__name { font-size: 14px; }
.hqpm-publish-select .hqpm-picker__desc {
  margin-top: 2px;
  font-size: 12px;
}
.hqpm-picker__chevron {
  flex: none;
  align-self: center;
  color: var(--hqpm-text-3);
  font-size: 20px;
  line-height: 1;
}
.hqpm-publish-select .hqpm-picker__item:hover .hqpm-picker__chevron { color: var(--hqpm-brand); }
.hqpm-publish-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  margin-bottom: 12px;
}
.hqpm-publish-banner__main {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.hqpm-publish-banner__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  flex: none;
  border-radius: 12px;
  border: 1px solid var(--hqpm-border);
  background: var(--hqpm-hover);
  color: var(--hqpm-text-2);
}
.hqpm-publish-banner__icon--plugin {
  border-color: var(--hqpm-icon-border);
  background: var(--hqpm-icon-bg);
  color: var(--hqpm-icon-fg);
}
.hqpm-publish-banner__icon--skill {
  border-color: #c9e5d4;
  background: #e7f4ec;
  color: #2b6e4a;
}
body[data-ds-dark-theme] .hqpm-publish-banner__icon--skill {
  border-color: #1c4a36;
  background: #102e22;
  color: #5fd39b;
}
.hqpm-publish-banner__text { min-width: 0; }
.hqpm-publish-banner__row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.hqpm-publish-banner__name {
  font-size: 14px;
  font-weight: 600;
  color: var(--hqpm-text);
}
.hqpm-publish-banner__note {
  margin: 2px 0 0;
  color: var(--hqpm-text-3, var(--hqpm-text-2));
  font-size: 11px;
}
.hqpm-publish-details .hqpm-share-preview {
  position: sticky;
  top: 16px;
  align-self: start;
  max-height: calc(100vh - 130px);
  overflow-y: auto;
}
.hqpm-publish-details { grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: 24px; }
.hqpm-publish-details .hqpm-publish-left { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.hqpm-publish-details .hqpm-publish-banner,
.hqpm-publish-details .hqpm-publish-form,
.hqpm-publish-details .hqpm-share-preview {
  border-radius: 16px;
  border: 1px solid var(--hqpm-border);
  background: var(--hqpm-surface);
  box-shadow: 0 1px 2px rgba(24, 36, 28, 0.04);
}
.hqpm-publish-details .hqpm-publish-banner { margin-bottom: 0; padding: 16px; }
.hqpm-publish-form { padding: 22px; }
.hqpm-publish-form .hqpm-field { margin-top: 0; margin-bottom: 16px; }
.hqpm-publish-form .hqpm-field-row {
  align-items: start;
  margin-bottom: 16px;
}
.hqpm-publish-form .hqpm-field-row > .hqpm-field {
  margin-top: 0;
  margin-bottom: 0;
}
.hqpm-publish-form .hqpm-field__label {
  font-size: 12px;
  line-height: 1.4;
}
.hqpm-publish-form .hqpm-input,
.hqpm-publish-form .hqpm-select,
.hqpm-publish-form .hqpm-textarea {
  min-height: 38px;
  padding: 8px 12px;
  border-radius: 9px;
  background: var(--hqpm-bg);
  font-size: 13px;
  line-height: 1.5;
}
.hqpm-publish-form .hqpm-textarea {
  min-height: 68px;
  padding: 8px 12px;
}
.hqpm-publish-form .hqpm-more-details { margin-top: 0; padding: 0; overflow: hidden; border-radius: 12px; }
.hqpm-publish-form .hqpm-more-details > summary {
  padding: 10px 14px;
  background: var(--hqpm-bg);
  font-size: 12px;
}
.hqpm-publish-form .hqpm-more-details[open] > summary { border-bottom: 1px solid var(--hqpm-border); }
.hqpm-publish-form .hqpm-more-details > .hqpm-field { padding: 0 14px; }
.hqpm-publish-form .hqpm-more-details > .hqpm-field:first-of-type { margin-top: 12px; }
.hqpm-publish-form .hqpm-more-details > .hqpm-field:last-child { margin-bottom: 14px; }
.hqpm-preview-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
  color: var(--hqpm-brand);
}
.hqpm-preview-heading .hqpm-panel__title { margin: 0; color: var(--hqpm-text); }
.hqpm-publish-details .hqpm-share-preview { padding: 20px; }
.hqpm-publish-details .hqpm-share-preview > .hqpm-preview-meta {
  padding: 12px;
  margin-bottom: 12px;
  border: 1px solid var(--hqpm-border-soft);
  border-radius: 12px;
  background: var(--hqpm-bg);
}
.hqpm-publish-details .hqpm-preview-meta dt { font-size: 11px; }
.hqpm-publish-details .hqpm-preview-meta dd { font-size: 14px; font-weight: 600; }
.hqpm-publish-details .hqpm-tree {
  max-height: 180px;
  padding: 12px;
  border-radius: 12px;
  background: var(--hqpm-bg);
}
.hqpm-preflight {
  margin-top: 16px;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}
.hqpm-preflight__title {
  margin-bottom: 8px;
  color: var(--hqpm-text-2);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.hqpm-preflight__item {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 3px 0;
  color: var(--hqpm-text-2);
  font-size: 12px;
}
.hqpm-preflight__ok { color: var(--hqpm-primary); flex: none; }
.hqpm-preflight__warn { color: var(--hqpm-warning, #b26a00); flex: none; }
.hqpm-inspect {
  margin-top: 14px;
  padding: 0;
  overflow: hidden;
  border-radius: 12px;
  background: transparent;
}
.hqpm-inspect > summary {
  padding: 9px 12px;
  background: var(--hqpm-bg);
  font-size: 11.5px;
}
.hqpm-inspect__body {
  padding: 12px;
  border-top: 1px solid var(--hqpm-border);
  background: var(--hqpm-surface);
}
.hqpm-share-actions { display: block; margin-top: 16px; }
.hqpm-share-actions .hqpm-btn {
  width: 100%;
  justify-content: center;
  padding: 10px 16px;
  border-radius: 12px;
  font-size: 13px;
}
.hqpm-publish-success {
  max-width: 560px;
  width: 100%;
  margin: 20px auto 0;
  padding: 36px 28px;
  text-align: center;
}
.hqpm-publish-success__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 52px;
  height: 52px;
  margin-bottom: 14px;
  border-radius: 999px;
  background: var(--hqpm-primary-soft);
  color: var(--hqpm-primary);
}
.hqpm-publish-success__title {
  margin: 0 0 6px;
  color: var(--hqpm-text);
  font-size: 18px;
  font-weight: 600;
}
.hqpm-publish-success__sub {
  margin: 0 0 16px;
  color: var(--hqpm-text-2);
  font-size: 13px;
  line-height: 1.5;
}
.hqpm-publish-success__file {
  display: inline-block;
  margin-bottom: 18px;
  padding: 6px 10px;
  border: 1px solid var(--hqpm-border-soft);
  border-radius: 8px;
  background: var(--hqpm-bg);
  color: var(--hqpm-text-2);
  font-size: 12px;
}
.hqpm-excluded-modal { width: min(560px, 100%); }
.hqpm-excluded-modal__sub {
  margin: 4px 0 0;
  color: var(--hqpm-text-2);
  font-size: 12px;
  line-height: 1.45;
}
.hqpm-excluded-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.hqpm-excluded-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  border: 1px solid var(--hqpm-border-soft);
  border-radius: 9px;
  background: var(--hqpm-bg);
}
.hqpm-picker__reason {
  color: var(--hqpm-text-2);
  font-size: 12px;
}
@media (max-width: 980px) {
  .hqpm-publish-banner { align-items: flex-start; }
}
@media (max-width: 720px) {
  .hqpm-publish-select { padding: 16px; }
  .hqpm-publish-form { padding: 14px; }
  .hqpm-publish-banner { flex-direction: column; align-items: stretch; }
}

/* ── My Submissions: grouped cards & filter pills ──────────────────────── */
.hqpm-sub-pills {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin: 0 0 16px;
}
.hqpm-sub-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--hqpm-text-2);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.3;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease, border-color 0.12s ease;
}
.hqpm-sub-pill:hover {
  background: var(--hqpm-hover);
  color: var(--hqpm-text);
}
.hqpm-sub-pill--active {
  border-color: var(--hqpm-brand);
  background: var(--hqpm-brand);
  color: var(--hqpm-on-brand, #fff);
  box-shadow: 0 1px 2px rgba(24, 36, 28, 0.12);
}
.hqpm-sub-pill--active:hover {
  background: var(--hqpm-brand);
  color: var(--hqpm-on-brand, #fff);
}
.hqpm-sub-pill__count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 17px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--hqpm-soft);
  color: var(--hqpm-text-2);
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
}
.hqpm-sub-pill--active .hqpm-sub-pill__count {
  background: color-mix(in srgb, #fff 24%, transparent);
  color: #fff;
}
.hqpm-sub--group {
  gap: 0;
  padding: 0;
  overflow: hidden;
  border-radius: 16px;
  background: var(--hqpm-surface);
  border: 1px solid var(--hqpm-border);
  box-shadow: 0 1px 2px rgba(24, 36, 28, 0.03);
}
.hqpm-sub--group .hqpm-sub__body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px 18px;
}
.hqpm-sub__title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.hqpm-sub--group .hqpm-sub__name { font-size: 14px; }
.hqpm-sub__version {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border: 1px solid color-mix(in srgb, var(--hqpm-brand) 20%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--hqpm-brand) 8%, var(--hqpm-surface));
  color: var(--hqpm-brand);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
}
.hqpm-sub__versions-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border: 1px solid var(--hqpm-border-soft);
  border-radius: 6px;
  background: var(--hqpm-soft);
  color: var(--hqpm-text-2);
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1.5;
  white-space: nowrap;
}
.hqpm-sub__desc--clamp {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 1;
  overflow: hidden;
}
.hqpm-sub__footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 14px;
  margin-top: 2px;
  padding-top: 10px;
  border-top: 1px solid var(--hqpm-border-soft);
}
.hqpm-sub__footer .hqpm-sub__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.hqpm-sub__footer .hqpm-sub__meta svg { flex: none; opacity: 0.7; }
.hqpm-sub__toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  border: 0;
  background: transparent;
  padding: 2px 0;
  color: var(--hqpm-text-2);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
}
.hqpm-sub__toggle:hover { color: var(--hqpm-brand); }
.hqpm-sub__chevron { transition: transform 0.15s ease; }
.hqpm-sub__chevron--open { transform: rotate(180deg); }
.hqpm-sub__panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 14px 18px 16px 22px;
  border-top: 1px solid var(--hqpm-border-soft);
  background: color-mix(in srgb, var(--hqpm-bg) 65%, var(--hqpm-surface));
}
.hqpm-sub__panel[hidden] { display: none; }
.hqpm-sub-version {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-left: 12px;
  border-left: 2px solid var(--hqpm-border);
}
.hqpm-sub-version:first-child { border-left-color: var(--hqpm-brand); }
.hqpm-sub-version__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.hqpm-sub-version__num {
  padding: 1px 6px;
  border: 1px solid var(--hqpm-border-soft);
  border-radius: 6px;
  background: var(--hqpm-surface);
  color: var(--hqpm-text);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.5;
}
.hqpm-sub-version__date {
  margin-left: auto;
  color: var(--hqpm-text-3);
  font-size: 11px;
  white-space: nowrap;
}
.hqpm-sub-version__notes {
  flex-basis: 100%;
  color: var(--hqpm-text-2);
  font-size: 11.5px;
  font-style: italic;
  line-height: 1.45;
}
.hqpm-sub-timeline {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-left: 1px;
}
.hqpm-sub-event {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  color: var(--hqpm-text-2);
  font-size: 11.5px;
  line-height: 1.45;
}
.hqpm-sub-event::before {
  content: "";
  flex: none;
  align-self: center;
  width: 5px;
  height: 5px;
  border-radius: 999px;
  background: currentColor;
  opacity: 0.5;
}
.hqpm-sub-event__label { color: var(--hqpm-text); font-weight: 600; }
.hqpm-sub-event__time { color: var(--hqpm-text-3); font-size: 10.5px; }
.hqpm-sub-event__note { color: var(--hqpm-text-2); }
.hqpm-status__dot {
  flex: none;
  width: 5px;
  height: 5px;
  border-radius: 999px;
  background: currentColor;
}
@media (max-width: 640px) {
  .hqpm-sub--group .hqpm-sub__body { padding: 14px; }
  .hqpm-sub__panel { padding: 12px 14px 14px 16px; }
  .hqpm-sub-version__notes { flex-basis: 100%; }
}

/* ═══════════════════════════════════════════════════════════════════════
   Installed redesign: inline update status, single-row toolbar, cards,
   list view, details drawer
   ═══════════════════════════════════════════════════════════════════════ */

.hqpm-tabbar { flex-wrap: wrap; row-gap: 4px; }
.hqpm-tabbar__actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.hqpm-last-checked {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--hqpm-text-3);
  font-size: 11.5px;
  white-space: nowrap;
}
.hqpm-last-checked__dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--hqpm-border-2);
}
.hqpm-last-checked--ok .hqpm-last-checked__dot { background: #3f9e6b; }

.hqpm-installed-tab { display: flex; flex-direction: column; }
.hqpm-inst-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 12px;
  margin-bottom: 16px;
}
.hqpm-inst-seg {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--hqpm-border-soft);
  border-radius: 11px;
  background: var(--hqpm-soft);
}
.hqpm-inst-seg .hqpm-segment {
  gap: 6px;
  padding: 5px 11px;
  border-radius: 8px;
  font-size: 12.5px;
}
.hqpm-inst-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--hqpm-text) 6%, var(--hqpm-surface));
  color: var(--hqpm-text-2);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1;
}
.hqpm-inst-seg .hqpm-segment--active .hqpm-inst-count {
  background: var(--hqpm-surface);
  color: var(--hqpm-brand);
}

.hqpm-inst-toolbar__right {
  display: flex;
  flex: 1 1 280px;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
}
.hqpm-inst-search {
  position: relative;
  display: flex;
  flex: 1 1 160px;
  align-items: center;
  min-width: 140px;
  max-width: 300px;
}
.hqpm-inst-search__icon {
  position: absolute;
  left: 11px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--hqpm-text-3);
  pointer-events: none;
}
.hqpm-inst-search__input {
  width: 100%;
  height: 36px;
  padding: 0 30px 0 32px;
  border: 1px solid var(--hqpm-border-2);
  border-radius: 9px;
  background: var(--hqpm-surface);
  color: var(--hqpm-text);
  font: inherit;
  font-size: 12.5px;
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.hqpm-inst-search__input::placeholder { color: var(--hqpm-text-3); }
.hqpm-inst-search__input::-webkit-search-cancel-button { display: none; }
.hqpm-inst-search__input:focus {
  border-color: var(--hqpm-brand);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--hqpm-brand) 15%, transparent);
}
.hqpm-inst-search__clear {
  position: absolute;
  right: 7px;
  top: 50%;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--hqpm-text-3);
  cursor: pointer;
}
.hqpm-inst-search__clear:hover { background: var(--hqpm-soft); color: var(--hqpm-text); }

.hqpm-inst-source { position: relative; flex: none; }
.hqpm-inst-source__btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 36px;
  padding: 0 10px;
  border: 1px solid var(--hqpm-border-2);
  border-radius: 9px;
  background: var(--hqpm-surface);
  color: var(--hqpm-text-2);
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}
.hqpm-inst-source__btn:hover {
  border-color: color-mix(in srgb, var(--hqpm-brand) 35%, var(--hqpm-border-2));
  background: var(--hqpm-hover);
  color: var(--hqpm-text);
}
.hqpm-inst-source__btn svg { color: var(--hqpm-text-3); }
.hqpm-inst-source__chev { flex: none; }

.hqpm-inst-view {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--hqpm-border-2);
  border-radius: 9px;
  background: var(--hqpm-surface);
}
.hqpm-inst-view__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--hqpm-text-3);
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.hqpm-inst-view__btn:hover { color: var(--hqpm-text); background: var(--hqpm-soft); }
.hqpm-inst-view__btn--active,
.hqpm-inst-view__btn--active:hover {
  background: var(--hqpm-brand-soft);
  color: var(--hqpm-brand);
}

.hqpm-imenu {
  position: absolute;
  z-index: 30;
  min-width: 160px;
  padding: 5px;
  border: 1px solid var(--hqpm-border);
  border-radius: 12px;
  background: var(--hqpm-surface);
  box-shadow: 0 12px 32px rgba(24, 40, 30, 0.16);
}
.hqpm-imenu__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding: 6px 9px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--hqpm-text-2);
  font: inherit;
  font-size: 12.5px;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.hqpm-imenu__item:hover:not(:disabled) { background: var(--hqpm-hover); color: var(--hqpm-text); }
.hqpm-imenu__item:disabled { opacity: 0.5; cursor: default; }
.hqpm-imenu__item--selected { color: var(--hqpm-brand); font-weight: 600; }
.hqpm-imenu__item--danger { color: var(--hqpm-danger); }
.hqpm-imenu__item--danger:hover:not(:disabled) { background: var(--hqpm-danger-bg); color: var(--hqpm-danger); }
.hqpm-imenu__sep { height: 1px; margin: 4px 6px; background: var(--hqpm-border-soft); }
.hqpm-inst-source__menu { right: 0; top: calc(100% + 6px); }

.hqpm-inst-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 14px;
}
.hqpm-icard {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--hqpm-border);
  border-radius: 16px;
  background: var(--hqpm-surface);
  cursor: pointer;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.hqpm-icard:hover {
  border-color: color-mix(in srgb, var(--hqpm-brand) 32%, var(--hqpm-border));
  box-shadow: 0 6px 20px rgba(24, 40, 30, 0.07);
}
.hqpm-icard__head { display: flex; align-items: flex-start; gap: 10px; min-width: 0; }
.hqpm-icard__titles { display: flex; flex: 1; flex-direction: column; gap: 1px; min-width: 0; }
.hqpm-icard__name {
  display: block;
  max-width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--hqpm-text);
  font: inherit;
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.4;
  text-align: left;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hqpm-icard__name:hover { color: var(--hqpm-brand); }
.hqpm-icard__meta {
  color: var(--hqpm-text-3);
  font-size: 11.5px;
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hqpm-icard__menu { position: relative; flex: none; margin: -2px -4px 0 0; }
.hqpm-icard__more { width: 28px; height: 28px; color: var(--hqpm-text-3); }
.hqpm-icard__more:hover { color: var(--hqpm-text); }
.hqpm-icard__menu-panel { right: 0; top: calc(100% + 4px); width: 152px; }
.hqpm-icard__desc {
  flex: 1;
  min-height: calc(1.55em * 2);
  margin: 0;
  color: var(--hqpm-text-2);
  font-size: 12.5px;
  line-height: 1.55;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.hqpm-icard__update { display: flex; }
.hqpm-icard__update .hqpm-btn { align-self: flex-start; }
.hqpm-icard__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--hqpm-border-soft);
}
.hqpm-icard__tags { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; min-width: 0; }
.hqpm-icard__actions { display: flex; flex: none; align-items: center; gap: 8px; }
.hqpm-installed__ver {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 6px;
  background: var(--hqpm-soft);
  color: var(--hqpm-text-2);
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1.5;
  white-space: nowrap;
}

.hqpm-ilist {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--hqpm-border);
  border-radius: 16px;
  background: var(--hqpm-surface);
}
.hqpm-ilist__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 16px;
  cursor: pointer;
  transition: background-color 0.12s ease;
}
.hqpm-ilist__row + .hqpm-ilist__row { border-top: 1px solid var(--hqpm-border-soft); }
.hqpm-ilist__row:hover { background: var(--hqpm-hover); }
.hqpm-ilist__main { display: flex; flex: 1; align-items: flex-start; gap: 11px; min-width: 0; }
.hqpm-ilist__text { flex: 1; min-width: 0; }
.hqpm-ilist__title-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.hqpm-ilist__name {
  max-width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--hqpm-text);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hqpm-ilist__name:hover { color: var(--hqpm-brand); }
.hqpm-ilist__desc {
  margin: 2px 0 0;
  color: var(--hqpm-text-2);
  font-size: 12px;
  line-height: 1.45;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hqpm-ilist__right { display: flex; flex: none; align-items: center; gap: 10px; }
.hqpm-ilist__source { color: var(--hqpm-text-3); font-size: 11.5px; white-space: nowrap; }
.hqpm-ilist__remove { color: var(--hqpm-text-3); }
.hqpm-ilist__remove:hover:not(:disabled) { background: var(--hqpm-danger-bg); color: var(--hqpm-danger); }

.hqpm-empty.hqpm-iempty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 56px 24px;
  border: 1px dashed var(--hqpm-border-2);
  border-radius: 16px;
  background: var(--hqpm-surface);
}
.hqpm-iempty__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 14px;
  background: var(--hqpm-brand-soft);
  color: var(--hqpm-brand);
}
.hqpm-iempty__title { margin: 0; color: var(--hqpm-text-2); font-size: 13px; font-weight: 500; }

.hqpm-scrim--drawer { align-items: stretch; justify-content: flex-end; padding: 0; }
.hqpm-drawer {
  display: flex;
  flex-direction: column;
  width: min(420px, 100vw);
  height: 100%;
  border-left: 1px solid var(--hqpm-border);
  background: var(--hqpm-surface);
  box-shadow: -18px 0 50px rgba(24, 40, 30, 0.18);
  animation: hqpm-drawer-in 0.18s ease-out;
}
@keyframes hqpm-drawer-in {
  from { transform: translateX(24px); opacity: 0.4; }
  to { transform: translateX(0); opacity: 1; }
}
.hqpm-drawer__head {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 16px 18px;
  border-bottom: 1px solid var(--hqpm-border-soft);
}
.hqpm-drawer__titles { flex: 1; min-width: 0; }
.hqpm-drawer__title {
  margin: 0;
  color: var(--hqpm-text);
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.hqpm-drawer__sub { margin: 2px 0 0; color: var(--hqpm-text-3); font-size: 11px; overflow-wrap: anywhere; }
.hqpm-drawer__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 18px;
  min-height: 0;
  overflow-y: auto;
  padding: 18px;
}
.hqpm-drawer__badges { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.hqpm-drawer__ok {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--hqpm-brand);
  font-size: 11px;
  font-weight: 500;
}
.hqpm-drawer__section { display: flex; flex-direction: column; gap: 6px; }
.hqpm-drawer__label {
  margin: 0;
  color: var(--hqpm-text-3);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.hqpm-drawer__desc {
  margin: 0;
  color: var(--hqpm-text-2);
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.hqpm-drawer__facts {
  display: flex;
  flex-direction: column;
  gap: 9px;
  margin: 0;
  padding: 12px 14px;
  border: 1px solid var(--hqpm-border-soft);
  border-radius: 12px;
  background: var(--hqpm-bg);
}
.hqpm-drawer__facts > div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  font-size: 12.5px;
}
.hqpm-drawer__facts dt { color: var(--hqpm-text-3); }
.hqpm-drawer__facts dd {
  margin: 0;
  color: var(--hqpm-text);
  font-weight: 500;
  text-align: right;
  overflow-wrap: anywhere;
}
.hqpm-drawer__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 18px;
  border-top: 1px solid var(--hqpm-border-soft);
  background: var(--hqpm-bg);
}
.hqpm-drawer__foot-right { display: flex; align-items: center; gap: 8px; }

/* Bundle detail view: a bundle opens its contained plugin inventory in place. */
.hqpm-bundle-detail__bar {
  display: flex;
  align-items: center;
  margin-bottom: 10px;
}
.hqpm-bundle-detail__back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.hqpm-bundle-detail__head {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px 16px;
  margin-bottom: 12px;
  background: var(--hqpm-surface);
  border: 1px solid var(--hqpm-border);
  border-radius: var(--hqpm-radius);
}
.hqpm-bundle-detail__title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--hqpm-text);
}
.hqpm-bundle-detail__sub {
  margin: 2px 0 0;
  font-size: 11px;
  color: var(--hqpm-text-3);
}
.hqpm-bundle-detail__badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.hqpm-bundle-detail__desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--hqpm-text-2);
}
.hqpm-bundle-detail__notice {
  margin: 0;
  font-size: 12px;
  color: var(--hqpm-warning, #b45309);
}
.hqpm-bundle-plugins {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.hqpm-bundle-plugin {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  background: var(--hqpm-surface);
  border: 1px solid var(--hqpm-border);
  border-radius: var(--hqpm-radius);
}
.hqpm-bundle-plugin__main {
  min-width: 0;
  flex: 1;
}
.hqpm-bundle-plugin__title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.hqpm-bundle-plugin__name {
  font-size: 13px;
  font-weight: 600;
  color: var(--hqpm-text);
}
.hqpm-bundle-plugin__id {
  font-size: 11px;
  color: var(--hqpm-text-3);
}
.hqpm-bundle-plugin__desc {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--hqpm-text-2);
}
.hqpm-bundle-plugin__reason {
  margin: 4px 0 0;
  font-size: 11px;
  color: var(--hqpm-text-3);
}
.hqpm-bundle-plugin__warning {
  margin: 4px 0 0;
  font-size: 11px;
  color: var(--hqpm-warning, #b45309);
}
.hqpm-bundle-plugin__actions {
  display: flex;
  align-items: center;
  flex-shrink: 0;
}
.hqpm-bundle-plugin--clickable { cursor: pointer; }
.hqpm-bundle-plugin--clickable:hover { border-color: var(--hqpm-border-strong, var(--hqpm-border)); }

@media (max-width: 720px) {
  .hqpm-inst-toolbar { align-items: stretch; }
  .hqpm-inst-toolbar__right { justify-content: flex-start; }
  .hqpm-inst-search { max-width: none; }
  .hqpm-ilist__source { display: none; }
  .hqpm-icard__desc { -webkit-line-clamp: 3; }
}
@media (max-width: 560px) {
  .hqpm-tabbar__actions { flex-wrap: wrap; width: 100%; justify-content: space-between; }
  .hqpm-last-checked { order: 2; flex-basis: 100%; }
  .hqpm-inst-grid { grid-template-columns: minmax(0, 1fr); }
  .hqpm-ilist__row { flex-wrap: wrap; }
  .hqpm-ilist__right { justify-content: flex-end; width: 100%; }
}
`
