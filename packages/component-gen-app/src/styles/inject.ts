/**
 * `@huaqiu/component-gen-app` — scoped stylesheet.
 *
 * Injected as a `<style>` tag (never a CSS import) so both build surfaces work:
 * the standalone vite bundle AND the DSH client-module bundle (tsdown has no
 * CSS pipeline). Reuses the `hq-genhit__*` class vocabulary (shared with
 * `dsh-tool-symbol-footprint`) plus an `cga-*` app-shell layer. Uses the same
 * DSW design tokens so the app follows the host palette in DSH.
 */
export const APP_STYLE_ID = 'hq-cga-styles'
export const APP_PLUGIN_ID = '@huaqiu/component-gen-app'

const CSS = `
/* ── shared with dsh-tool-symbol-footprint (editor + preview) ─────────────── */
.hq-genhit__stage { position: relative; display: flex; align-items: center; justify-content: center; width: 100%; box-sizing: border-box; background: var(--dsw-alias-markdown-code-block, #0a1929); overflow: hidden; }
.hq-genhit__stage--symbol, .hq-genhit__stage--footprint { height: 300px; }
.hq-genhit__canvas { display: block; width: 100%; height: 100%; background: var(--dsw-alias-markdown-code-block, #0a1929); }
.hq-genhit__stage-msg { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 10px 14px; box-sizing: border-box; font: var(--dsw-font-xxs-12, 12px/1.4 system-ui, sans-serif); color: var(--dsw-alias-label-secondary, currentColor); text-align: center; }
.hq-genhit__editor { padding: 0 12px 4px; }
.hq-genhit__geom { display: block; width: 100%; height: auto; touch-action: none; }
.hq-genhit__body { fill: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.08)); stroke: var(--dsw-alias-label-primary, currentColor); stroke-width: 1.5; }
.hq-genhit__pad { fill: var(--dsw-alias-accent-primary, currentColor); opacity: 0.85; }
.hq-genhit__ball { fill: var(--dsw-alias-accent-primary, currentColor); opacity: 0.85; }
.hq-genhit__epad { fill: var(--dsw-alias-accent-primary, currentColor); opacity: 0.25; stroke: var(--dsw-alias-accent-primary, currentColor); stroke-width: 1; stroke-dasharray: 2 2; }
.hq-genhit__pkg { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; padding: 0 0 8px; }
.hq-genhit__badge--pkg { border-color: var(--dsw-alias-accent-primary, currentColor); color: var(--dsw-alias-accent-primary, currentColor); }
.hq-genhit__pkg-meta { font: var(--dsw-font-xxs-12, 12px/1.4 system-ui, sans-serif); color: var(--dsw-alias-label-secondary, currentColor); }
.hq-genhit__pkg-meta--sep { opacity: 0.85; }
.hq-genhit__dimline { stroke: var(--dsw-alias-label-secondary, currentColor); stroke-width: 1; }
.hq-genhit__dimlabel { fill: var(--dsw-alias-label-secondary, currentColor); font: 11px/1 system-ui, sans-serif; }
.hq-genhit__dimlabel--clickable { cursor: pointer; }
.hq-genhit__dimlabel--clickable:hover { fill: var(--dsw-alias-accent-primary, currentColor); text-decoration: underline; }
.hq-genhit__tol { fill: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary, currentColor)); font: 9px/1 ui-monospace, SFMono-Regular, Menlo, monospace; }
.hq-genhit__arrow { fill: var(--dsw-alias-label-secondary, currentColor); }
.hq-genhit__handle { fill: var(--dsw-alias-accent-primary, currentColor); stroke: var(--dsw-alias-bg-layer-1, #fff); stroke-width: 1.5; cursor: ew-resize; }
.hq-genhit__handle--h { cursor: ns-resize; }
.hq-genhit__handle--wh { cursor: nwse-resize; }
.hq-genhit__drag-hint { padding: 0 2px 6px; font: var(--dsw-font-xxs-12, 12px/1.4 system-ui, sans-serif); color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary, currentColor)); }
.hq-genhit__fields { display: flex; flex-wrap: wrap; gap: 8px 12px; padding: 0 0 10px; }
.hq-genhit__field { display: inline-flex; align-items: center; gap: 6px; }
.hq-genhit__field-label { font: var(--dsw-font-xxs-12, 12px/1.4 system-ui, sans-serif); color: var(--dsw-alias-label-secondary, currentColor); }
.hq-genhit__field-label--edited { color: var(--dsw-alias-accent-primary, currentColor); }
.hq-genhit__field-tag { font: 10px/1.2 system-ui, sans-serif; padding: 1px 4px; border-radius: 4px; }
.hq-genhit__field-tag--ai { color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary, currentColor)); border: 1px solid var(--dsw-alias-border-l1, currentColor); }
.hq-genhit__field-tag--edited { color: var(--dsw-alias-accent-primary, currentColor); border: 1px solid var(--dsw-alias-accent-primary, currentColor); }
.hq-genhit__field-input { width: 72px; padding: 3px 6px; border-radius: 6px; border: 1px solid var(--dsw-alias-border-l1, currentColor); background: var(--dsw-alias-bg-layer-1, transparent); color: var(--dsw-alias-label-primary, currentColor); font: var(--dsw-font-xxs-12, 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace); }
.hq-genhit__field--invalid .hq-genhit__field-input { border-color: var(--dsw-alias-state-error-primary, currentColor); }
.hq-genhit__field-unit { font: var(--dsw-font-xxs-12, 12px/1.4 system-ui, sans-serif); color: var(--dsw-alias-label-secondary, currentColor); }
.hq-genhit__adv { padding: 0 0 8px; }
.hq-genhit__adv-toggle { display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--dsw-alias-border-l1, currentColor); border-radius: 6px; padding: 3px 8px; background: var(--dsw-alias-bg-layer-1, transparent); color: var(--dsw-alias-label-secondary, currentColor); font: var(--dsw-font-xxs-12, 12px/1.4 system-ui, sans-serif); cursor: pointer; }
.hq-genhit__fields--adv { padding-top: 8px; }
.hq-genhit__validation { display: flex; align-items: baseline; gap: 6px; padding: 6px 10px; margin: 0 0 10px; border-radius: 6px; font: var(--dsw-font-xxs-12, 12px/1.4 system-ui, sans-serif); color: var(--dsw-alias-label-secondary, currentColor); background: var(--dsw-alias-interactive-bg-hover, transparent); }
.hq-genhit__validation--warn { color: var(--dsw-alias-state-warning-primary, var(--dsw-alias-state-error-primary, currentColor)); background: var(--dsw-alias-state-warning-bg, transparent); }
.hq-genhit__validation-detail { opacity: 0.85; }

/* ── app shell (cga-*) — tokens/geometry follow dsh's Modal + settings dialog
   (mask-1/mask-blur, layer-2 + elevation, r24 dialog, 28x28 r8 close, 13px/500
   labels, r8 inputs on bg-layer-3 with border-l4, capsule sm buttons) ─────── */
.cga-app { display: flex; flex-direction: column; gap: 12px; width: 100%; box-sizing: border-box; padding: 0 16px 4px; font: var(--dsw-font-s-14, 14px/1.5 system-ui, sans-serif); color: var(--dsw-alias-label-primary, currentColor); }
.cga-app__body { display: flex; flex-direction: column; gap: 12px; max-width: 680px; }
.cga-app__head { position: sticky; top: 0; z-index: 8; display: flex; align-items: center; gap: 8px; padding: 16px 0 12px; border-bottom: 0.5px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.2));}
.cga-app__head-title { font-size: 16px; line-height: 24px; font-weight: 500; color: var(--dsw-alias-label-primary, currentColor); padding-left: 15px;}
.cga-app__head-close { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; margin-left: auto; padding: 0; border: none; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary, currentColor); cursor: pointer; }
.cga-app__head-close:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.08)); }
.cga-panel { border-radius: 8px; background: var(--dsw-alias-bg-layer-1, transparent); overflow: hidden; }
.cga-panel__body { padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.cga-upload { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 12px; box-sizing: border-box; overflow: hidden; min-height: 0; border: 1px dashed var(--dsw-alias-border-l3, currentColor); border-radius: 12px; background: var(--dsw-alias-bg-layer-3, transparent); cursor: pointer; transition: background 120ms ease, border-color 120ms ease; }
.cga-upload:hover { border-color: var(--dsw-alias-brand-primary, var(--dsw-alias-accent-primary, currentColor)); background: var(--dsw-alias-interactive-bg-hover, transparent); }
.cga-upload--dragging { border-color: var(--dsw-alias-brand-primary, var(--dsw-alias-accent-primary, currentColor)); background: var(--dsw-alias-interactive-bg-hover, transparent); }
.cga-upload__thumb { max-width: 100%; max-height: 100px; flex: 0 1 auto; min-height: 0; border-radius: 8px; object-fit: contain; background: var(--dsw-alias-bg-layer-1, transparent); }
.cga-upload__filename { max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cga-upload__text { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary, currentColor)); text-align: center; }
.cga-upload__browse { margin-top: 2px; height: 28px; padding: 0 10px; border: 0.5px solid var(--dsw-alias-border-l3, currentColor); border-radius: 14px; background: transparent; color: var(--dsw-alias-label-primary, currentColor); font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; }
.cga-upload__browse:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.08)); }
.cga-field { display: flex; flex-direction: column; gap: 6px; }
.cga-field__label { font-size: 13px; font-weight: 500; line-height: 1.5; color: var(--dsw-alias-label-primary, currentColor); }
.cga-field__input, .cga-field__select { height: 34px; padding: 0 12px; border: 0.5px solid var(--dsw-alias-border-l4, currentColor); border-radius: 8px; background: var(--dsw-alias-bg-layer-3, transparent); color: var(--dsw-alias-label-primary, currentColor); font: inherit; font-size: 13px; line-height: 1.5;width: 140px; }
.cga-field__input:focus-visible, .cga-field__select:focus-visible { outline: none; border-color: var(--dsw-alias-brand-primary, var(--dsw-alias-accent-primary, currentColor)); }
.cga-field__input:disabled, .cga-field__select:disabled { opacity: 0.55; cursor: default; }
.cga-field__input::placeholder { color: var(--dsw-alias-label-dimmed, var(--dsw-alias-label-tertiary, currentColor)); }
.cga-field__input--grow, .cga-field__select--grow { width: auto; flex: 1 1 auto; min-width: 0; }
/* Symbol page: empty-state row (input + Generate) and result-state 2-column summary. */
.cga-symbol-input { display: flex; flex-direction: column; gap: 6px; flex: 1 1 auto; min-width: 0; }
.cga-symbol-input__row { display: flex; align-items: flex-end; gap: 8px; }
.cga-symbol-input__row .cga-symbol-input { flex: 1 1 auto; }
.cga-symbol-input__side { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.cga-symbol-input__actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
.cga-input-summary { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); gap: 12px; align-items: stretch; }
.cga-input-summary__source { min-width: 0; }
/* Compact replace card (after generation): thumbnail + replace affordance. */
.cga-upload--compact { padding: 10px; gap: 6px; min-height: 0; }
.cga-upload--compact .cga-upload__thumb { max-height: 72px; max-width: 100%; }
.cga-upload--compact .cga-upload__filename { max-width: 100%; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.cga-upload__compact-hint { font-size: 11px; color: var(--dsw-alias-accent-primary, var(--dsw-alias-label-secondary, currentColor)); }
.cga-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.cga-btn { display: inline-flex; align-items: center; justify-content: center; gap: 4px; height: 30px; padding: 0 12px; border: 0.5px solid transparent; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-primary, currentColor); font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; transition: background 120ms ease, opacity 120ms ease; }
.cga-btn:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.08)); }
.cga-btn:disabled { opacity: 0.45; cursor: default; }
.cga-btn--primary { background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-accent-primary, currentColor)); border-color: transparent; color: var(--dsw-alias-label-primary-foreground, #fff); }
.cga-btn--primary:hover { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-accent-primary, currentColor)); }
.cga-btn--primary:disabled { opacity: 0.6; }
.cga-btn--outline { border: 0.5px solid var(--dsw-alias-border-l3, currentColor); }
.cga-btn--outline:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.08)); }

/* ── SVG dimension editor (NextChat editFootprint port) ───────────────────── */
.cga-eip { display: flex; flex-direction: column; gap: 12px; }
.cga-eip__hint { margin: 0; font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-secondary, currentColor); }
.cga-eip__notfound { margin: 0; font-size: 14px; line-height: 1.6; color: var(--dsw-alias-label-primary, currentColor); }
.cga-eip__body { display: grid; grid-template-columns: minmax(0, 2fr) minmax(150px, 1fr); gap: 12px; align-items: start; }
.cga-eip__stage { min-width: 0; display: flex; flex-direction: column; align-items: center; border: 0.5px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.2)); border-radius: 12px; background: #fff; padding: 12px; box-sizing: border-box; }
.cga-eip__canvas { position: relative; width: 100%; max-width: 330px; margin: 0 auto; }
.cga-eip__inline { width: 100%; max-width: 330px; margin-top: 10px; padding-top: 10px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; border-top: 1px solid #e5e7eb; }
.cga-eip__inline-field { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 3px 6px; border-radius: 6px; background: #f3f4f6; min-width: 0; }
.cga-eip__inline-label { font-size: 11px; line-height: 1.4; color: #374151; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cga-eip__inline-input { width: 68px; flex: none; padding: 2px 4px; border: 1px solid #d1d5db; border-radius: 4px; background: #fff; color: #111827; font: 11px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; text-align: right; }
.cga-eip__sidepanel { min-width: 0; display: flex; flex-direction: column; gap: 10px; }
.cga-eip__side-label { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary, currentColor); }
/* 上传原图：编辑器侧栏与结果/历史预览共用，图片随容器缩放不溢出。 */
.cga-source { display: flex; flex-direction: column; gap: 6px; min-width: 0; max-width: 100%; overflow: hidden; }
.cga-source__label { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary, currentColor); }
.cga-source__img { display: block; width: 160px; max-width: 100%; height: 110px; box-sizing: border-box; object-fit: contain; border: 0.5px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.2)); border-radius: 8px; background: var(--dsw-alias-bg-layer-3, transparent); }
.cga-source__thumb { display: inline-flex; align-self: flex-start; max-width: 100%; padding: 0; border: 0; border-radius: 8px; background: none; cursor: zoom-in; }
.cga-source__thumb:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, currentColor); outline-offset: 2px; }
/* 点击缩略图后的放大预览。 */
.cga-lightbox { position: fixed; inset: 0; z-index: 1500; display: flex; align-items: center; justify-content: center; padding: 24px; box-sizing: border-box; background: rgba(0, 0, 0, 0.72); cursor: zoom-out; }
.cga-lightbox__img { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: 12px; background: #fff; cursor: default; }
/* 结果页顶栏：左侧返回/下载，右侧上传原图，同一行。 */
.cga-result__bar { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.cga-result__bar-left { display: flex; flex-wrap: wrap; gap: 8px; }
.cga-result__bar-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; justify-content: flex-end; }
.cga-result__placebar { display: flex; align-items: center; justify-content: flex-start; gap: 10px; padding-top: 2px; }
.cga-place-control { display: inline-flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.cga-place-control .cga-checkline { align-self: center; padding: 0; }
.cga-checkline { display: inline-flex; align-items: center; gap: 8px; align-self: flex-start; padding: 2px 2px 4px; font-size: 13px; line-height: 1.5; color: var(--dsw-alias-label-primary, currentColor); cursor: pointer; user-select: none; }
.cga-checkline input[type="checkbox"] { width: 14px; height: 14px; margin: 0; accent-color: var(--dsw-alias-brand-primary, var(--dsw-alias-accent-primary, currentColor)); cursor: pointer; }
.cga-source--inline { flex-direction: row; align-items: self-start; gap: 8px; }
.cga-source--inline .cga-source__img { width: 96px; height: 72px; }
.cga-source--inline .cga-source__thumb { align-self: center; }
.cga-eip__bg { display: block; width: 100%; height: auto; user-select: none; }
.cga-eip__side { margin-top: 24px; }
.cga-eip__point { position: absolute; z-index: 5; padding: 1px 5px; border-radius: 6px; border: 1px solid transparent; font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; color: #1f2329; background: transparent; white-space: nowrap; }
.cga-eip__point--editable { cursor: pointer; border-color: #c9cdd4; background: #f7f8fa; }
.cga-eip__point--editable:hover { border-color: var(--dsw-alias-brand-primary, #1664ff); color: var(--dsw-alias-brand-primary, #1664ff); background: #eef4ff; }
.cga-eip__editor { position: absolute; z-index: 10; }
.cga-eip__input, .cga-eip__select { height: 26px; width: 72px; padding: 0 6px; box-sizing: border-box; border: 1px solid var(--dsw-alias-brand-primary, var(--dsw-alias-accent-primary, currentColor)); border-radius: 6px; background: var(--dsw-alias-bg-layer-1, #fff); color: var(--dsw-alias-label-primary, currentColor); font: inherit; font-size: 12px; }
.cga-eip__select { width: 84px; padding: 0 4px; }
.cga-eip__divider-h { position: absolute; box-sizing: border-box; height: 2px; width: 8px; border-top: 1px solid var(--dsw-alias-label-secondary, currentColor); }
.cga-eip__divider-v { position: absolute; box-sizing: border-box; height: 8px; width: 2px; border-left: 1px solid var(--dsw-alias-label-secondary, currentColor); }
.cga-eip__fields { display: flex; flex-direction: column; gap: 8px; }
.cga-eip__stat { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 30px; padding: 4px 10px; box-sizing: border-box; border: 0.5px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.2)); border-radius: 6px; background: var(--dsw-alias-bg-layer-3, transparent); }
.cga-eip__field { display: flex; align-items: center; gap: 10px; height: 30px; }
.cga-eip__field-label { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary, currentColor); }
.cga-eip__reextract { display: flex; flex-direction: column; gap: 6px; }
.cga-eip__reextract-row { display: flex; align-items: center; gap: 6px; }
.cga-eip__reextract-row .cga-eip__field-select { flex: 1 1 auto; min-width: 0; width: auto; }
.cga-eip__field-input, .cga-eip__field-select { height: 28px; padding: 0 8px; box-sizing: border-box; border: 0.5px solid var(--dsw-alias-border-l4, currentColor); border-radius: 6px; background: var(--dsw-alias-bg-layer-3, transparent); color: var(--dsw-alias-label-primary, currentColor); font: inherit; font-size: 12px; }
.cga-eip__field-input { width: 76px; text-align: right; }
.cga-eip__field-select { width: 96px; }
.cga-eip__field-value { font-size: 12px; color: var(--dsw-alias-label-primary, currentColor); }
.cga-eip__extract { height: 26px; padding: 0 10px; border: 0.5px solid var(--dsw-alias-border-l3, currentColor); border-radius: 6px; background: transparent; color: var(--dsw-alias-brand-primary, var(--dsw-alias-accent-primary, currentColor)); font: inherit; font-size: 12px; cursor: pointer; }
.cga-eip__extract:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.08)); }
.cga-eip__actions { display: flex; gap: 8px; padding-top: 10px; border-top: 0.5px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.2)); }
.cga-eip__actions .cga-btn { flex: 1 1 0; min-width: 0; padding: 0 8px; }
.cga-eip__actions-active { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.08)); border-color: var(--dsw-alias-brand-primary, var(--dsw-alias-accent-primary, currentColor)); }
.cga-app__head-actions { display: flex; align-items: center; gap: 8px; margin-left: auto; }
.cga-banner { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 8px; font-size: 12px; line-height: 1.5; }
.cga-banner--info { color: var(--dsw-alias-label-secondary, currentColor); background: var(--dsw-alias-interactive-bg-hover, transparent); }
.cga-banner--warn { color: var(--dsw-alias-state-warning-primary, currentColor); background: var(--dsw-alias-state-warning-bg, transparent); }
.cga-banner--error { color: var(--dsw-alias-state-error-primary, currentColor); background: var(--dsw-alias-state-error-bg, transparent); }
.cga-progress { display: flex; align-items: center; gap: 8px; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary, currentColor); }
.cga-toast { position: fixed; left: 50%; top: 24px; transform: translateX(-50%); z-index: 1200; display: flex; align-items: center; gap: 8px; padding: 8px 16px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2, #fff); box-shadow: var(--dsw-elevation-prominent, 0 4px 16px rgba(0,0,0,0.16)); font-size: 13px; line-height: 1.4; color: var(--dsw-alias-label-primary, currentColor); pointer-events: none; }
.cga-spinner { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--dsw-alias-border-l3, currentColor); border-top-color: var(--dsw-alias-brand-primary, var(--dsw-alias-accent-primary, currentColor)); animation: cga-spin 0.8s linear infinite; flex: none; }
@keyframes cga-spin { to { transform: rotate(360deg); } }
.cga-history { display: flex; flex-direction: column; gap: 6px; }
.cga-history__item { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border: 0.5px solid var(--dsw-alias-border-l2, rgba(127,127,127,0.2)); border-radius: 8px; }
.cga-history__meta { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
.cga-history__title { font-size: 13px; line-height: 1.5; color: var(--dsw-alias-label-primary, currentColor); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cga-history__sub { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary, currentColor)); }
.cga-history__act { border: 0; background: none; color: var(--dsw-alias-brand-primary, var(--dsw-alias-accent-primary, currentColor)); font: inherit; font-size: 12px; line-height: 1.5; cursor: pointer; padding: 2px 4px; }
.cga-history__act:hover { color: var(--dsw-alias-label-primary, currentColor); }
.cga-auth { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border-radius: 8px; background: var(--dsw-alias-interactive-bg-hover, transparent); font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary, currentColor); }

/* ── extract phase — left/right layout ─────────────────────────────────── */
.cga-extract { display: flex; flex-direction: column; gap: 10px; align-items: stretch; }
.cga-extract__upload { width: 100%; min-width: 0; box-sizing: border-box; }
.cga-extract__tip { margin: 0; font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary, currentColor)); }
.cga-extract__row { display: flex; align-items: center; gap: 8px; }
.cga-extract__row .cga-field__label { white-space: nowrap; }
.cga-actions--block { flex-direction: column; }
.cga-btn--block { width: 100%; }

/* History modal — same chrome as dsh's Modal/settings dialog. */
.cga-history-dialog { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; padding: 24px; box-sizing: border-box; }
.cga-history-dialog__mask { position: absolute; inset: 0; background: var(--dsw-alias-bg-mask-1); backdrop-filter: var(--dsw-mask-blur); }
.cga-history-dialog__panel { position: relative; z-index: 1; display: flex; flex-direction: column; width: min(480px, 100%); max-height: min(560px, calc(100vh - 48px)); overflow: hidden; border-radius: 24px; background: var(--dsw-alias-bg-layer-2); box-shadow: var(--dsw-elevation-prominent); }
.cga-history-dialog__head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 20px 14px 8px 24px; }
.cga-history-dialog__title { font-size: 16px; line-height: 24px; font-weight: 500; color: var(--dsw-alias-label-primary, currentColor); }
.cga-history-dialog__body { flex: 1; min-height: 0; overflow-y: auto; padding: 0 24px 24px; }

/* Central-panel host (dsh main slot): the workspace fills the content area
   and owns its own scrolling instead of floating as a modal. */
.cga-main { flex: 1 1 auto; width: 100%; height: 100%; min-height: 0; overflow-y: auto; box-sizing: border-box; }

/* ── mobile / portrait ────────────────────────────────────────────────────
   Narrow viewports stack the two-column layouts vertically and keep the
   dimension canvas aligned by scaling it as a whole (zoom also scales the
   absolutely-positioned data points, so they stay on the artwork). */
@media (max-width: 560px) {
  .cga-input-summary { grid-template-columns: minmax(0, 1fr); }
  .cga-eip__body { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 720px) {
  .cga-app { padding: 0 12px 12px; }
  .cga-app__head { padding: 12px 0 10px; }
  .cga-app__head-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cga-input-summary { grid-template-columns: minmax(0, 1fr); }
  .cga-extract__row { flex-wrap: wrap; }
  .cga-extract__row .cga-field__select--grow { flex: 1 1 120px; }
  .cga-eip__body { grid-template-columns: minmax(0, 1fr); }
  .cga-eip__stage { padding: 10px; }
  .cga-eip__sidepanel { width: 100%; }
  .cga-source__img { height: 90px; }
  .cga-source--inline .cga-source__img { width: 84px; height: 62px; }
  .cga-lightbox { padding: 12px; }
  .cga-eip__actions { flex-wrap: wrap; }
  .cga-toast { max-width: calc(100vw - 24px); box-sizing: border-box; }
  .cga-history-dialog { padding: 12px; }
  .cga-history-dialog__panel { max-height: calc(100vh - 24px); border-radius: 16px; }
}
`

export function injectAppStyles(): void {
  if (typeof document === 'undefined') return
  // 已有样式表时直接覆盖内容：插件热更新（不整页刷新）时旧规则不会残留，
  // 避免新 DOM 配旧 CSS 造成布局错乱。
  const existing = document.getElementById(APP_STYLE_ID)
  if (existing) {
    existing.textContent = CSS
    return
  }
  const style = document.createElement('style')
  style.id = APP_STYLE_ID
  style.setAttribute('data-plugin', APP_PLUGIN_ID)
  style.textContent = CSS
  document.head.appendChild(style)
}

export function removeAppStyles(): void {
  if (typeof document === 'undefined') return
  document.getElementById(APP_STYLE_ID)?.remove()
}
