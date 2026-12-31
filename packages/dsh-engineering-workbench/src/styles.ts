import { bomStyles } from './bom-styles'

const studioStyles = `
.ew{--studio-canvas:#fff;--studio-green:#1F6B43;--studio-green-hover:#175434;--studio-soft:#EBF4EE;--studio-soft-border:#BBD7C6;--studio-teal:#0F766E;--studio-teal-soft:#E6F5F2;--studio-teal-border:#A7D8D2;--studio-teal-solid:#0F766E;--studio-teal-hover:#0D625B;--studio-blue:#1E60B5;--studio-blue-soft:#EBF3FC;--studio-blue-border:#B6D2F2;--studio-amber:#B45309;--studio-amber-soft:#FEF6E7;--studio-amber-border:#F3D299;--studio-slate:#222520;--studio-slate-soft:#EEEFEB;--studio-slate-border:#D6D8D2;--studio-slate-solid:#222520;--studio-slate-hover:#333733;--studio-danger:#B42318;--studio-danger-soft:#FDE8E8;--studio-primary:#1F6B43;--studio-primary-hover:#175434;--studio-on-primary:#fff;--studio-border:#DFDFD7;--studio-surface:#F7F7F3;--studio-ink:#222520;--studio-muted:#6D7069;--studio-white:#fff;position:relative;background:var(--studio-canvas);color:var(--studio-ink)}
.ew[data-theme=dark],body[data-ds-dark-theme] .ew,:root[data-theme=dark] .ew{--studio-canvas:var(--dsw-alias-bg-base,#151517);--studio-green:var(--dsw-alias-state-success-secondary,#4ED17E);--studio-green-hover:var(--dsw-alias-state-success-primary,#22C55E);--studio-soft:var(--dsw-alias-state-success-tertiary,#233C2C);--studio-soft-border:color-mix(in srgb,var(--dsw-alias-state-success-primary,#22C55E) 42%,transparent);--studio-teal:#7BD9CE;--studio-teal-soft:#15332F;--studio-teal-border:#2C5F59;--studio-teal-solid:#0E6E66;--studio-teal-hover:#0B5C55;--studio-blue:var(--dsw-alias-state-business-primary,#7AAAFF);--studio-blue-soft:var(--dsw-alias-state-business-tertiary,#34415B);--studio-blue-border:color-mix(in srgb,var(--dsw-alias-state-business-primary,#7AAAFF) 40%,transparent);--studio-amber:var(--dsw-alias-state-warn-primary,#F59E0B);--studio-amber-soft:var(--dsw-alias-state-warn-tertiary,#3A2A10);--studio-amber-border:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#F59E0B) 40%,transparent);--studio-slate:var(--dsw-alias-label-secondary,#CFD3D6);--studio-slate-soft:var(--dsw-alias-bg-layer-3,#353638);--studio-slate-border:var(--dsw-alias-border-l2,rgba(255,255,255,.12));--studio-slate-solid:var(--dsw-alias-bg-layer-3,#353638);--studio-slate-hover:var(--dsw-alias-interactive-bg-hover-solid,#353638);--studio-danger:var(--dsw-alias-state-error-primary,#F87C7C);--studio-danger-soft:color-mix(in srgb,var(--dsw-alias-state-error-primary,#F87C7C) 16%,transparent);--studio-primary:#1F6B43;--studio-primary-hover:#227A4C;--studio-on-primary:#fff;--studio-border:var(--dsw-alias-border-l2,rgba(255,255,255,.12));--studio-surface:var(--dsw-alias-bg-layer-2,#2C2C2E);--studio-ink:var(--dsw-alias-label-primary,#F9FAFB);--studio-muted:var(--dsw-alias-label-secondary,#CFD3D6);--studio-white:var(--dsw-alias-bg-layer-1,#232324)}
.ew button,.ew select,.ew input:not([type=checkbox]){background:var(--studio-white);border-color:var(--studio-border);border-radius:7px}
.ew .ew-head{color:var(--studio-ink);background:var(--studio-surface);border-bottom:1px solid var(--studio-border)}
.ew .ew-head button:not(.ew-primary){color:var(--studio-ink)}
.ew .ew-head select{background:var(--studio-white);color:var(--studio-ink);border-color:var(--studio-border)}
.ew .ew-head .ew-project-browse-icon{color:inherit}
.ew .ew-tools{padding:10px 12px;gap:6px;border-bottom:1px solid var(--studio-border);flex:none}
.ew .ew-files{flex:none;row-gap:4px}
.ew .ew-files button{white-space:nowrap}
.ew .ew-files select{max-width:min(200px,52cqw)}
.ew .ew-tools button,.ew .ew-service button{border-radius:999px;font-weight:500}
.ew button[aria-pressed=true],.ew .ew-primary,.ew .ew-price-order,.ew .ew-mech-order-primary{background:var(--studio-primary);color:var(--studio-on-primary);border-color:var(--studio-primary);font-weight:600}
.ew button[aria-pressed=true]:hover,.ew .ew-primary:hover,.ew .ew-price-order:hover:not(:disabled){background:var(--studio-primary-hover)}
.ew .ew-link{border:0;background:transparent;color:var(--studio-green);margin-inline-start:auto;font-weight:600;padding:3px}
.ew .ew-link:hover{text-decoration:underline}
.ew .ew-outline{color:var(--studio-green);border-color:var(--studio-green);background:var(--studio-white);font-weight:600}
.ew .ew-outline:hover:not(:disabled){background:var(--studio-soft)}
.ew .ew-chip,.ew .ew-count{background:var(--studio-soft);color:var(--studio-green);padding:2px 7px;border-radius:999px;font-size:11px;font-weight:600;margin-left:5px}
.ew .ew-count{background:var(--studio-surface);color:var(--studio-muted)}
.ew button[aria-pressed=true] .ew-chip,.ew button[aria-pressed=true] .ew-count{background:color-mix(in srgb,#fff 20%,transparent);color:#fff}
.ew .ew-status{margin-inline-start:auto;padding:2px 9px;border-radius:999px;border:1px solid var(--studio-border);background:var(--studio-surface);color:var(--studio-muted);font-size:11px;font-weight:600;white-space:nowrap}
.ew .ew-status[data-tone=warn]{background:var(--studio-amber-soft);color:var(--studio-amber);border-color:var(--studio-amber-border)}
.ew .ew-status[data-tone=info]{background:var(--studio-blue-soft);color:var(--studio-blue);border-color:var(--studio-blue-border)}
.ew .ew-status[data-tone=ok]{background:var(--studio-soft);color:var(--studio-green);border-color:var(--studio-soft-border)}
/* The BOM table's accent keeps the prototype green in the light palette, and the
   host's own success token in the dark one where brand-primary turns near-white. */
.ew .ew-manufacture[data-manufacturing-tab=BOM]{--bom-green:#1F6B43}
.ew[data-theme=dark] .ew-manufacture[data-manufacturing-tab=BOM],body[data-ds-dark-theme] .ew .ew-manufacture[data-manufacturing-tab=BOM],:root[data-theme=dark] .ew .ew-manufacture[data-manufacturing-tab=BOM]{--bom-green:var(--dsw-alias-state-success-secondary,#4ED17E)}
.ew .ew-bom-filters{gap:2px}
.ew .ew-bom-filters button{display:inline-flex;align-items:center;gap:4px;padding:8px 8px 7px;border:0;border-bottom:2px solid transparent;border-radius:0;background:transparent;color:var(--bom-label,#6D7069);font-size:12px;font-weight:500;white-space:nowrap}
.ew .ew-bom-filters button:hover{background:transparent;color:var(--bom-green,#1F6B43)}
.ew .ew-bom-filters button[aria-pressed=true],.ew .ew-bom-filters button[aria-pressed=true]:hover{border-radius:0;background:transparent;border-bottom-color:var(--bom-green,#1F6B43);color:var(--bom-green,#1F6B43);font-weight:600}
.ew .ew-bom-filters button span{font-variant-numeric:tabular-nums;opacity:.75}
.ew .ew-bom-search{gap:6px}
.ew .ew-bom-search button{flex:none;padding:4px 10px;border:1px solid var(--studio-border);border-radius:7px;background:var(--studio-white);color:var(--bom-green,#1F6B43);font-size:12px;font-weight:600;white-space:nowrap}
.ew .ew-bom-search button:hover:not(:disabled){background:var(--studio-soft)}
.ew .ew-price-badge{border-radius:999px;padding:2px 7px}
.ew .ew-manufacture[data-manufacturing-tab=order]{padding:14px;gap:12px;flex:1 1 0;min-height:0}
.ew .ew-manufacture[data-manufacturing-tab=order] header:not(.ew-pricing){padding:0;justify-content:flex-start}
.ew .ew-manufacture[data-manufacturing-tab=order] header strong{font-size:15px}
.ew .ew-manufacture .ew-pricing{background:var(--studio-surface);padding:12px;border:1px solid var(--studio-border);border-radius:12px}
.ew-pricing label{margin-right:auto}
.ew-pricing input{width:64px;text-align:center}
.ew .ew-query-progress{display:flex;align-items:center;gap:8px;flex:0 0 auto;min-width:0;max-width:100%;padding:6px 10px;border-radius:8px;font-size:12px;line-height:1.4;color:var(--studio-green);background:var(--studio-soft);border:1px solid var(--studio-soft-border)}
.ew-pricing .ew-query-progress{flex-basis:100%}
.ew .ew-bom-page .ew-files .ew-query-progress{flex:0 1 auto;margin:0;max-width:100%}
.ew-query-progress progress{flex:none;width:140px;height:6px;appearance:none;-webkit-appearance:none;border:0;border-radius:999px;overflow:hidden;background:color-mix(in srgb,var(--studio-green) 16%,transparent)}
.ew-query-progress progress::-webkit-progress-bar{background:color-mix(in srgb,var(--studio-green) 16%,transparent);border-radius:999px}
.ew-query-progress progress::-webkit-progress-value{background:var(--studio-green);border-radius:999px;transition:inline-size .2s ease}
.ew-query-progress progress::-moz-progress-bar{background:var(--studio-green);border-radius:999px}
.ew-query-progress-row{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums}
.ew .ew-prices,.ew-service-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;padding:0;border:0}
.ew .ew-price-card,.ew-service{padding:14px;gap:9px;border-radius:12px;border:1px solid var(--studio-border);background:var(--studio-white)}
.ew .ew-price-card[data-kind=bom]{grid-column:1/-1;background:var(--studio-surface)}
.ew .ew-price-card[data-kind=bom] .ew-price-total{grid-column:2;grid-row:1/3;align-self:center}
.ew .ew-price-card[data-kind=bom] small{grid-column:1}
.ew .ew-price-card[data-kind=bom] dt{justify-content:start}
.ew .ew-price-card[data-kind=pcb],.ew .ew-price-card[data-kind=smt]{grid-template-rows:auto 1fr auto}
.ew .ew-price-card dt{font-size:13px;color:var(--studio-ink)}
.ew .ew-price-card .ew-price-quote{max-width:100%}
.ew .ew-price-card dd{font-family:ui-monospace,monospace;font-size:15px}
.ew .ew-price-card small,.ew small{color:var(--studio-muted)}
.ew .ew-price-order{border-radius:8px;grid-row:3}
.ew .ew-price-card .ew-price-params small{margin-right:8px}
.ew .ew-service[data-mode="3d-print"] .ew-price-badge{color:var(--studio-teal);background:var(--studio-teal-soft);border-color:var(--studio-teal-border)}
.ew .ew-service[data-mode=cnc] .ew-price-badge{color:var(--studio-slate);background:var(--studio-slate-soft);border-color:var(--studio-slate-border)}
.ew .ew-mech-link{margin:0;border-radius:10px}
.ew .ew-service{display:grid;grid-template-columns:1fr auto;grid-template-rows:auto 1fr auto auto;min-width:0}
.ew-service>div{display:flex;flex-wrap:wrap;gap:5px;grid-column:1/-1;align-content:start}
.ew .ew-service button{font-size:12px;overflow-wrap:anywhere;max-width:100%}
.ew .ew-service .ew-primary{grid-column:1/-1;border-radius:8px;padding:7px}
.ew .ew-service[data-mode="3d-print"] .ew-primary,.ew [data-kind="3d-print"].ew-mech-order-cta{background:var(--studio-teal-solid);border-color:var(--studio-teal-solid);color:#fff}
.ew .ew-service[data-mode="3d-print"] .ew-primary:hover,.ew [data-kind="3d-print"].ew-mech-order-cta:hover{background:var(--studio-teal-hover)}
.ew .ew-service[data-mode=cnc] .ew-primary,.ew [data-kind=cnc].ew-mech-order-cta{background:var(--studio-slate-solid);border-color:var(--studio-slate-solid);color:#fff}
.ew .ew-service[data-mode=cnc] .ew-primary:hover,.ew [data-kind=cnc].ew-mech-order-cta:hover{background:var(--studio-slate-hover)}
.ew .ew-bom-page,.ew .ew-fab-files{display:flex;flex-direction:column;flex:1;min-height:0}
.ew .ew-handoff{border-top:1px solid var(--studio-border);gap:4px;padding:6px 12px}
.ew .ew-handoff small{flex:1;min-width:160px}
.ew .ew-pane{position:relative}
.ew .ew-selection{position:absolute;left:10px;bottom:12px;z-index:3;max-width:70%;max-height:50%;overflow:auto;padding:5px 10px;border-radius:9px;border:1px solid var(--studio-border);background:var(--studio-white);color:var(--studio-ink);font-size:12px;box-shadow:0 2px 10px rgb(0 0 0 / .22)}
.ew .ew-selection label{display:block;padding:2px 0}
.ew .ew-selection summary{cursor:pointer}
.ew .ew-zoom{display:flex;align-items:center;gap:6px}
.ew .ew-drawings[data-stacked=true]{flex-direction:column}
.ew .ew-empty{display:flex;flex:1;align-items:center;justify-content:center;gap:8px}
.ew .ew-empty+.ew-content{display:none}
.ew .ew-toast{position:absolute;bottom:12px;inset-inline:12px;z-index:30;width:fit-content;margin:auto;padding:9px 14px;background:#222520;color:#fff;border-radius:10px;pointer-events:none;box-shadow:0 6px 20px rgb(0 0 0 / .3),0 0 0 1px rgb(255 255 255 / .1)}
.ew .ew-orders .ew-order{border-color:var(--studio-border);border-radius:12px;background:var(--studio-white);padding:12px}
.ew .ew-order-title{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.ew .ew-order-title button,.ew-order-body small button{padding:0 3px;border:none;font-weight:600;text-align:left;overflow-wrap:anywhere}
.ew .ew-order-title button:hover{color:var(--studio-green)}
.ew .ew-order-chip[data-tone=draft],.ew [data-category=pcba] .ew-order-thumb,.ew [data-category=pcba] .ew-order-title span{color:var(--studio-blue);background:var(--studio-blue-soft);border-color:var(--studio-blue-border)}
.ew .ew-order-chip[data-tone=warn]{color:var(--studio-amber);background:var(--studio-amber-soft);border-color:var(--studio-amber-border)}
.ew .ew-order-chip[data-tone=ok],.ew [data-category=pcb] .ew-order-thumb,.ew [data-category=pcb] .ew-order-title span{color:var(--studio-green);background:var(--studio-soft);border-color:var(--studio-soft-border)}
.ew [data-category=3d-print] .ew-order-thumb,.ew [data-category=3d-print] .ew-order-title span{color:var(--studio-teal);background:var(--studio-teal-soft);border-color:var(--studio-teal-border)}
.ew [data-category=cnc] .ew-order-thumb,.ew [data-category=cnc] .ew-order-title span{color:var(--studio-slate);background:var(--studio-slate-soft);border-color:var(--studio-slate-border)}
.ew .ew-order-thumb{border-radius:8px;background:var(--studio-surface)}
.ew .ew-details{border:1px solid var(--studio-border);background:var(--studio-white);color:var(--studio-ink);width:min(540px,94vw);max-height:88vh;border-radius:14px;padding:0;overflow:auto}
.ew .ew-details::backdrop{background:rgb(20 27 23 / .36)}
.ew .ew-details>div{padding:18px;overflow-wrap:anywhere}
.ew .ew-details ol{display:flex;gap:4px;list-style:none;padding:0}
.ew .ew-details li{flex:1;border-top:4px solid var(--studio-border);padding-top:5px;font-size:11px}
.ew .ew-details li[data-active=true]{border-color:var(--studio-green);color:var(--studio-green);font-weight:600}
.ew .ew-details .ew-order-meta{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;padding:12px;border-radius:8px;background:var(--studio-surface)}
.ew .ew-details .ew-order-actions{margin-top:14px;justify-content:end}
.ew .dsh3d-ui button{background:transparent;border:0;color:var(--dsh3d-control-fg);font:inherit;padding:0;border-radius:6px}
.ew .dsh3d-ui .dsh3d-icon-btn{width:28px;height:26px;padding:0}
.ew .dsh3d-ui .dsh3d-view-btn{height:26px;padding:0 8px;font-size:11px;font-weight:500;color:var(--dsh3d-view-fg)}
.ew .dsh3d-ui .dsh3d-select-btn{height:26px;padding:0 6px;gap:5px;font-size:11px}
.ew .dsh3d-ui .dsh3d-menu-item{width:100%;height:28px;padding:0 8px;justify-content:flex-start;gap:8px;font-size:12px;text-align:left}
.ew .dsh3d-ui .dsh3d-icon-btn:hover,.ew .dsh3d-ui .dsh3d-view-btn:hover,.ew .dsh3d-ui .dsh3d-select-btn:hover,.ew .dsh3d-ui .dsh3d-menu-item:hover{background:var(--dsh3d-hover)}
.ew .dsh3d-ui .dsh3d-view-btn[aria-pressed=true],.ew .dsh3d-ui .dsh3d-select-btn.active,.ew .dsh3d-ui .dsh3d-icon-btn.active{background:var(--dsh3d-active);color:var(--dsh3d-active-fg)}
.ew .dsh3d-ui .dsh3d-menu-item[aria-checked=true]{background:var(--dsh3d-active);color:var(--dsh3d-active-fg);font-weight:500}
.ew .dsh3d-ui input[type=range]{background:transparent;border:0;padding:0;border-radius:0}
.ew[data-view=orders] input{flex:1;min-width:150px}
@container(max-width:550px){.ew .ew-prices,.ew-service-grid{grid-template-columns:minmax(0,1fr)}.ew .ew-service{grid-template-rows:auto auto auto auto}.ew .ew-order-thumb{width:42px;flex-basis:42px;height:42px}.ew .ew-order-thumb svg{width:36px}}
`

export const styles = `
.ew-model{margin:0 6px 6px;min-height:180px}.ew-model-info{overflow-wrap:anywhere}.ew-model-picker{position:relative;cursor:pointer;padding:4px 8px;border:1px solid var(--dsw-alias-border-l2,#abbcac);border-radius:4px}.ew-model-picker input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}.ew-model-picker:focus-within{outline:2px solid #bf845d;outline-offset:1px}
.ew-file-control{display:inline-flex;flex-wrap:wrap;align-items:center;gap:4px;max-width:100%}.ew-files .ew-preview-toggle{padding:3px 6px;font-size:12px}
.ew .ew-content[data-preview=false]{min-height:0}.ew .ew-content[data-preview=false] .ew-main{min-height:0}
.ew-content{display:flex;flex:1;flex-direction:column;min-height:260px}.ew-content .ew-main{min-width:0}
.ew{container-type:inline-size;box-sizing:border-box;height:100%;min-height:0;display:flex;flex-direction:column;overflow:auto;background:var(--dsw-alias-bg-layer-1,#f7f4ed);color:var(--dsw-alias-label-primary,#213b30);font-size:13px;line-height:1.5;font-family:Inter,"PingFang SC","Microsoft YaHei",system-ui,sans-serif}
.ew-main{display:flex;flex:1;min-height:220px}.ew-main[data-manufacture=true] .ew-drawings{order:2;flex:1;min-width:0}.ew-manufacture{min-width:0}.ew *{box-sizing:border-box}.ew p{margin:12px}.ew button,.ew select,.ew input{font:inherit;color:inherit}
.ew button,.ew select,.ew input:not([type=checkbox]){background:var(--dsw-alias-bg-layer-1,#faf8f1);border:1px solid var(--dsw-alias-border-l2,#abbcac);border-radius:4px;padding:4px 8px}
.ew button{cursor:pointer}.ew button:disabled{opacity:.45;cursor:default}.ew :focus-visible{outline:2px solid #bf845d;outline-offset:1px}
.ew-head,.ew-tools,.ew-files,.ew-manufacture header,.ew-manufacture footer{display:flex;align-items:center;gap:8px;padding:8px 12px;flex-wrap:wrap}
/* The header owns the project completion list, which hangs down over the pane
   below it. It therefore has to outrank every layer the canvas floats on top of
   itself, or the list is painted under them: home button 10, drawer 20, overlap
   candidates 25, side-panel ball 80. Keep this number above all of those. */
.ew-head{min-height:32px;padding-block:3px;padding-right:76px;background:#153f35;color:#faf3df;flex:none;position:relative;z-index:90}
.ew-head span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:40%}.ew-head select,.ew-head button{background:#204d40;border-color:#739181;color:#fff5e2}.ew-head select{max-width:48%}
.ew-head [data-state=missing],.ew-head [data-state=moved]{color:#ffd9a8}
.ew-head .ew-project{display:flex;align-items:center;gap:6px;min-width:0;flex:1 1 auto;max-width:none;overflow:visible;white-space:normal}
/* One outline around the text and the arrow. The .ew-head span rule clips every
   span and caps it at 40%, so these selectors have to out-specify it: otherwise
   the completion list is painted inside a 24px-tall overflow:hidden box. */
.ew .ew-head .ew-project-field{
  position:relative;display:flex;align-items:stretch;min-width:0;flex:0 1 24em;max-width:none;
  overflow:visible;white-space:nowrap;border:1px solid var(--dsw-alias-border-l2,#9aa89f);border-radius:5px;
  background:var(--dsw-alias-bg-layer-1,#faf8f1);color:var(--dsw-alias-label-primary,#213b30);
}
.ew .ew-head .ew-project-field:focus-within{border-color:#bf845d;box-shadow:0 0 0 2px rgb(191 132 93 / .34)}
.ew .ew-head .ew-project-field input{
  flex:1 1 auto;width:100%;min-width:0;padding:3px 7px;border:0;border-radius:0;background:transparent;
  color:inherit;font:inherit;outline:none;box-shadow:none;
}
.ew .ew-head .ew-project-field input::placeholder{color:color-mix(in srgb,currentColor 55%,transparent)}
/* The folder button replaces the old dropdown arrow in the field's outline. */
.ew .ew-head .ew-project-browse-icon{
  flex:none;display:flex;align-items:center;justify-content:center;width:20px;padding:0;
  border:0;border-inline-start:1px solid color-mix(in srgb,currentColor 22%,transparent);
  border-radius:0 4px 4px 0;background:transparent;color:inherit;
}
.ew .ew-head .ew-project-browse-icon:hover{background:color-mix(in srgb,currentColor 9%,transparent)}
/* The folder glyph of the OS file-explorer entrypoint, from the prototype.
   It inherits the button's ink, so it stays legible on both the dark header
   and the light completion list; the accent colour is only for the list. */
.ew-browse-icon{width:14px;height:14px;flex:none;align-self:center}
/* The list is mounted in its own portal at the root of the document, not inside
   the header: a pane painted above the header is *outside* the header's stacking
   context, so a list nested in the header can be buried under it no matter what
   z-index it asks for. Its fixed coordinates come from the field's own rectangle
   (see place() in ProjectSwitcher), so the sides it does not use go back to auto.
   The z-index is the high end of the range on purpose: the list must outrank
   every chrome layer a panel can hold, and it is transient. The no-drag line
   keeps the desktop shell's window-drag rectangles from swallowing presses:
   those only re-enable button, input and friends, and an option is neither. */
.ew-project-menu{
  position:fixed;inset-block-start:0;inset-inline-start:0;
  inset-block-end:auto;inset-inline-end:auto;
  min-width:0;width:max-content;
  max-width:min(34em,calc(100vw - 24px));max-height:min(16em,42vh);overflow:auto;z-index:2147483000;
  margin:0;padding:3px;list-style:none;border:1px solid #abbcac;border-radius:6px;
  background:var(--dsw-alias-bg-layer-1,#faf8f1);color:var(--dsw-alias-label-primary,#213b30);
  box-shadow:0 12px 32px rgb(15 26 22 / .28);-webkit-app-region:no-drag;
  /* Everything here has to be restated: the list is portalled out of the panel,
     so it no longer inherits the panel's 13px and would show the page's default
     16px — every option bigger than the same option in the panel itself. The
     metrics below are the panel's, so a project reads the same in both. */
  box-sizing:border-box;font-size:13px;line-height:1.5;
}
/* Not scoped to the header any more: the list lives in a portal outside it. */
.ew-project-menu li{display:flex;align-items:baseline;gap:8px;padding:5px 8px;border-radius:4px;cursor:pointer;white-space:nowrap}
.ew-project-menu li>strong{flex:none}
.ew-project-menu li>span{flex:1 1 auto;min-width:0;max-width:none;overflow:hidden;text-overflow:ellipsis;color:#5d7367;font-size:12px}
.ew-project-menu li:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#236045) 8%,transparent)}
.ew-project-menu li[aria-selected=true]{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#236045) 15%,transparent)}
/* A file on disk is not a workspace project: separate it from the list. */
.ew-project-menu li.ew-project-browse-option{
  margin-top:3px;padding-top:7px;border-top:1px solid var(--dsw-alias-border-l2,#abbcac);
  border-radius:0 0 4px 4px;
}
.ew-project-menu li.ew-project-browse-option>strong,.ew-project-menu li.ew-project-browse-option>.ew-browse-icon{color:var(--dsw-alias-brand-text,#235642)}
.ew button[aria-pressed=true]{background:#235642;color:#fff8e9;border-color:#386c53}
.ew-tools,.ew-files{font-size:12px;padding-block:5px}.ew-files label{max-width:100%}.ew-files select{max-width:min(240px,70cqw)}.ew-drawings{display:flex;flex:1 0 200px;min-height:200px;padding:6px;gap:5px}.ew-pane{display:flex;flex-direction:column;flex:1;min-width:0;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2,#bac8bc);border-radius:5px;overflow:hidden}.ew [hidden]{display:none!important}
.ew-stage{position:relative;flex:1;min-height:140px}.ew-surface{position:absolute;inset:0;overflow:hidden}.ew-message{position:absolute;inset:15px;display:grid;place-content:center;text-align:center;pointer-events:none}.ew-pane small{padding:3px 8px}
.ew-manufacture{display:flex;flex:1;min-height:180px;flex-direction:column}.ew-manufacture header{justify-content:space-between}.ew-table-wrap{overflow:auto;flex:1}
.ew table{border-collapse:collapse;width:100%;text-align:left;font-size:12px}.ew th,.ew td{padding:6px 10px;border-bottom:1px solid var(--dsw-alias-border-l2,#c9d0c5)}.ew th{position:sticky;top:0;background:var(--dsw-alias-bg-layer-2,#e4e9de)}.ew tr[data-selected=true]{box-shadow:inset 3px 0 #ca906a;background:var(--dsw-alias-button-primary-dimmed)}
@container(max-width:580px){.ew-main[data-manufacture=true]{flex-direction:column-reverse;min-height:440px}.ew-drawings[data-review=true]{flex-direction:column;min-height:310px}.ew-head{padding-right:68px}.ew-tools,.ew-files{gap:4px}}
.ew[data-view=manufacture] .ew-main{flex-direction:column;min-height:0}
.ew[data-view=manufacture] .ew-drawings{flex:0 1 26%;min-height:140px}
.ew-manufacture{flex:1 1 300px;min-height:220px;overflow:auto}
.ew-pricing input{width:6em}.ew-manufacture .ew-pricing{justify-content:flex-start}
.ew-prices{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:8px 12px;margin:0;border-block:1px solid var(--dsw-alias-border-l2,#bac8bc)}
.ew-prices dt,.ew-manufacture td small{font-size:12px}.ew-prices dd{margin:2px 0;font-weight:600;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
/* Direct order cards: the same three-cell summary, each cell carrying its own order action.
   The label token is dark ink in light mode and light ink in dark mode; mixing a hue into
   it keeps the badges, hover cue and button legible in both palettes without a second
   set of rules for the host's dark selector. */
.ew-manufacture{--ew-price-pcb-accent:var(--studio-green,#1F6B43);--ew-price-smt-accent:color-mix(in srgb,#1E60B5 85%,var(--dsw-alias-label-primary,#222520));--ew-price-action-fill:#1F6B43}
.ew-price-card{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:8px;row-gap:4px;align-content:start;min-width:0}
.ew-price-card>dt{grid-column:1;display:flex;align-items:center;gap:5px;min-width:0;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-price-card>dt>span:last-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ew-price-card[data-kind=bom]>dt{justify-content:space-between}
.ew-price-card[data-kind=bom]>dt>span:first-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ew-price-badge{flex:none;font-size:10px;font-weight:600;letter-spacing:.3px;padding:0 5px;border:1px solid var(--dsw-alias-border-l2,#bac8bc);border-radius:3px;color:var(--dsw-alias-label-secondary,#5b6f63);background:color-mix(in srgb,currentColor 6%,transparent)}
.ew-price-badge[data-kind=pcb]{color:var(--ew-price-pcb-accent);border-color:color-mix(in srgb,var(--ew-price-pcb-accent) 60%,var(--dsw-alias-border-l2,#bac8bc));background:color-mix(in srgb,var(--ew-price-pcb-accent) 8%,transparent)}
.ew-price-badge[data-kind=smt]{color:var(--ew-price-smt-accent);border-color:color-mix(in srgb,var(--ew-price-smt-accent) 60%,var(--dsw-alias-border-l2,#bac8bc));background:color-mix(in srgb,var(--ew-price-smt-accent) 7%,transparent)}
.ew-price-card>dd{margin:0;font-weight:600;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.ew-price-card>dd.ew-price-total{grid-column:1/-1;font-size:14px}
.ew-price-card>dd.ew-price-quote{grid-column:2;grid-row:1;align-self:start;max-width:11em;font-size:12px;text-align:end}
.ew-price-card>small{grid-column:1/-1;min-width:0;font-size:11px;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew .ew-price-hint{grid-column:1/-1;margin:0;font-size:11px;line-height:1.4;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-price-params{position:relative;grid-column:1/-1;min-width:0}
.ew-price-factcue{display:inline-flex;align-items:center;gap:3px;font-size:11px;color:var(--ew-price-pcb-accent);cursor:default;border-bottom:1px dotted color-mix(in srgb,var(--ew-price-pcb-accent) 45%,transparent);outline:none}
.ew-price-factcue::before{content:'ⓘ';font-size:11px}
.ew-price-factcue:focus-visible{outline:2px solid #bf845d;outline-offset:1px}
.ew-price-popover{display:none;position:absolute;inset-inline:0;top:calc(100% + 4px);z-index:10;min-width:min(300px,72cqw);padding:8px;border:1px solid var(--dsw-alias-border-l2,#bac8bc);border-radius:6px;background:var(--dsw-alias-bg-layer-1,#faf8f1);color:var(--dsw-alias-label-primary,#213b30);box-shadow:0 8px 24px rgb(15 26 22 / .18)}
.ew-price-params:hover .ew-price-popover,.ew-price-params:focus-within .ew-price-popover{display:block}
.ew-price-popover strong{display:block;margin-bottom:5px;font-size:11px}
.ew-price-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(84px,1fr));gap:4px}
.ew-price-facts>div{display:grid;gap:1px;min-width:0;padding:3px 5px;border:1px solid var(--dsw-alias-border-l2,#d5dbd4);border-radius:4px;background:color-mix(in srgb,currentColor 3%,transparent)}
.ew-price-facts small{font-size:10px;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-price-facts span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,monospace;font-size:11px;font-weight:600}
/* Orderable cells share the same three rows so their buttons always sit on one
   line at the card foot, at the same size regardless of what the cells contain. */
.ew-price-card[data-kind=pcb],.ew-price-card[data-kind=smt]{grid-template-rows:auto 1fr auto}
.ew .ew-price-order{grid-column:1/-1;grid-row:3;display:inline-flex;align-items:center;justify-content:center;width:100%;height:32px;margin-top:2px;padding:0 10px;border-color:color-mix(in srgb,var(--ew-price-action-fill) 70%,transparent);border-radius:4px;background:var(--ew-price-action-fill);color:var(--dsw-alias-label-primary-inverted,#fff8e9);font-size:12px;font-weight:600;line-height:1;white-space:nowrap;overflow:hidden}
.ew .ew-price-order:hover:not(:disabled){background:color-mix(in srgb,var(--ew-price-action-fill) 85%,var(--dsw-alias-label-primary,#0f1115))}
.ew .ew-order-placed{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0;padding:5px 12px;border-bottom:1px solid var(--dsw-alias-border-l2,#bac8bc);font-size:12px;color:var(--ew-price-pcb-accent)}
.ew .ew-order-placed button{padding:2px 7px;font-size:11.5px}
.ew .ew-order-error{margin:0;padding:5px 12px;border-bottom:1px solid var(--dsw-alias-border-l2,#bac8bc);color:#b42318;font-size:12px;line-height:1.45;overflow-wrap:anywhere}
.ew-manufacture td{vertical-align:top}.ew-manufacture td small{display:block;margin-top:3px}.ew-manufacture td select{max-width:18em}
.ew-fab-file{display:flex;flex:1;min-height:160px;flex-direction:column}.ew-fab-file select{max-width:65cqw}
.ew-fab-file header{justify-content:flex-start}.ew-gerber{display:grid;flex:1;min-height:160px;place-items:center;background:#15332c}.ew-gerber img{width:100%;height:100%;max-height:65vh;min-height:140px;object-fit:contain}
.ew-coordinates{overflow:auto;flex:1;margin:0;padding:12px;white-space:pre;font:12px/1.6 ui-monospace,monospace}
.ew-position-scroll{flex:1;min-width:0;min-height:80px;overflow:auto;overscroll-behavior:contain}
.ew .ew-position-table{border-collapse:separate;border-spacing:0;font-size:11px;font-variant-numeric:tabular-nums;line-height:1.4;white-space:nowrap}
.ew .ew-position-table th,.ew .ew-position-table td{padding:5px 9px;border-inline-end:1px solid var(--dsw-alias-border-l2,#cad4cd)}
.ew .ew-position-table th{z-index:1}
.ew-position-table [data-numeric=true]{text-align:end}
.ew-position-table td span{display:block;max-width:18em;overflow:hidden;text-overflow:ellipsis}
.ew-position-table tbody tr:nth-child(even){background:color-mix(in srgb,currentColor 4%,transparent)}
${bomStyles}
${studioStyles}

.ew-mech-selected{padding:1px 7px;border:1px solid var(--studio-border);border-radius:999px;background:var(--studio-surface);color:var(--studio-muted);font-size:10px;font-weight:500;font-variant-numeric:tabular-nums}
.ew .ew-mech-picker{display:flex;flex-direction:column;gap:10px;min-width:0;padding:12px;border:1px solid var(--studio-soft-border);border-radius:12px;background:var(--studio-soft)}
.ew .ew-mech-picker-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12px}
.ew-mech-picker-lead{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;color:var(--studio-ink)}
.ew-mech-picker-warn{padding:1px 6px;border:1px solid var(--studio-amber-border);border-radius:4px;background:var(--studio-amber-soft);color:var(--studio-amber);font-size:10px;font-weight:500;white-space:nowrap}
.ew-mech-picker-actions{display:flex;align-items:center;gap:10px;flex:none;font-size:11px;font-weight:500}
.ew .ew-mech-picker-action{padding:0;border:0;border-radius:0;background:transparent;color:var(--studio-teal);font-size:11px;font-weight:500;line-height:1.4;cursor:pointer}
.ew .ew-mech-picker-action:hover{text-decoration:underline;background:transparent}
.ew .ew-mech-picker-action[data-action=clear]{color:var(--studio-muted)}
.ew .ew-mech-picker-action[data-action=clear]:hover{color:var(--studio-danger)}
.ew .ew-mech-picker-toggle{padding:2px 8px;border:1px solid var(--studio-soft-border);border-radius:999px;background:var(--studio-white);color:var(--studio-green);font-size:11px;font-weight:500;line-height:1.4;cursor:pointer;font-variant-numeric:tabular-nums}
.ew .ew-mech-picker-toggle:hover{background:var(--studio-soft)}
.ew-mech-picker-pills{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}
.ew-mech-picker-pills[data-expanded=true]{max-height:144px;overflow-y:auto;overscroll-behavior:contain;padding:2px 4px 0 0}
.ew .ew-mech-pill{display:inline-flex;align-items:center;min-width:0;max-width:min(215px,100%);padding:4px 10px;border:1px solid var(--studio-border);border-radius:999px;background:var(--studio-white);color:var(--studio-muted);font-size:12px;font-weight:500;line-height:1.45;cursor:pointer;overflow-wrap:normal}
.ew .ew-mech-pill>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ew .ew-mech-pill:hover{border-color:var(--studio-soft-border);color:var(--studio-green)}
.ew .ew-mech-pill[aria-pressed=true]{border-color:var(--studio-primary);background:var(--studio-primary);color:var(--studio-on-primary);font-weight:500}
.ew .ew-mech-pill[aria-pressed=true]:hover{background:var(--studio-primary-hover);border-color:var(--studio-primary-hover)}
.ew .ew-mech-more{padding:4px 10px;border:1px solid var(--studio-border);border-radius:999px;background:var(--studio-white);color:var(--studio-ink);font-size:12px;font-weight:500;line-height:1.45;cursor:pointer;font-variant-numeric:tabular-nums;white-space:nowrap}
.ew .ew-mech-more:hover{background:var(--studio-surface)}
.ew-mech-link{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:0 12px 10px;padding:9px 12px;border:1px solid var(--studio-soft-border,#BBD7C6);border-radius:10px;background:var(--studio-soft,#EBF4EE);color:var(--studio-ink,#222520);font-size:12px;line-height:1.45}
.ew-manufacture[data-manufacturing-tab=order] .ew-mech-link{margin:0}
.ew-mech-link-text{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.ew-mech-link-text strong{font-weight:600}
.ew-mech-link button{padding:1px 4px;border:0;background:none;color:var(--studio-green,#1F6B43);font:inherit;font-weight:600;white-space:nowrap;cursor:pointer}
.ew-mech-link button:hover{text-decoration:underline}
.ew-mech-order{display:flex;flex:1 1 auto;min-height:0;flex-direction:column;overflow:auto;color:var(--dsw-alias-label-primary,#1d2b21);font:12px/1.45 system-ui,sans-serif}
.ew-mech-order-head{position:sticky;top:0;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:8px 12px;border-bottom:1px solid var(--dsw-alias-border-l2,#bac8bc);background:var(--dsw-alias-bg-base,#fff)}
.ew-mech-order-title{display:flex;align-items:center;gap:8px;min-width:0}
.ew-mech-order-title h2{margin:0;font-size:13px;font-weight:700}
.ew-mech-order-modes{display:flex;gap:2px;padding:2px;border:1px solid var(--dsw-alias-border-l2,#bac8bc);border-radius:5px;background:color-mix(in srgb,currentColor 4%,transparent)}
.ew-mech-order-modes button{padding:2px 8px;border:0;border-radius:3px;background:none;color:var(--dsw-alias-label-primary,#1d2b21);font:inherit;cursor:pointer}
.ew-mech-order-modes button[aria-pressed=true]{background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1d2b21);font-weight:600;box-shadow:0 1px 2px rgb(0 0 0 / .12)}
.ew-mech-order-file-picker{display:flex;flex-direction:column;gap:4px}
.ew-mech-order-file-picker-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.ew-mech-order-file-picker-head .ew-mech-order-label{margin-bottom:0}
.ew-mech-order-file-toggle{padding:1px 7px;border:1px solid var(--dsw-alias-border-l2,#bac8bc);border-radius:4px;background:var(--dsw-alias-bg-base,#fff);color:inherit;font:inherit;cursor:pointer}
.ew-mech-order-file-toggle:disabled{opacity:.5;cursor:default}
.ew-mech-order-file-list{display:flex;flex-direction:column;gap:4px;padding:4px;border:1px solid var(--dsw-alias-border-l2,#d5dbd4);border-radius:4px;background:color-mix(in srgb,currentColor 2%,transparent)}
.ew-mech-order-file-item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 6px;border-radius:3px}
.ew-mech-order-file-item[data-selected=true]{background:color-mix(in srgb,#227a44 8%,transparent)}
.ew-mech-order-file-item>label:first-child{display:flex;align-items:center;gap:6px;min-width:0;flex:1 1 auto;cursor:pointer;overflow-wrap:anywhere}
.ew-mech-order-file-item input[type=checkbox]{margin:0;flex-shrink:0}
.ew-mech-order-file-name{min-width:0;overflow-wrap:anywhere}
.ew-mech-order-file-name small{display:block;font-size:10px;color:var(--dsw-alias-label-secondary,#5b6f63);overflow-wrap:anywhere}
.ew-mech-order-upload-confirm{display:flex;flex-direction:column;gap:6px}
.ew-mech-order-file-qty{display:flex;align-items:center;gap:4px;flex-shrink:0;font-size:10.5px;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-mech-order-file-qty input{width:62px!important}
.ew-mech-order-card .ew-mech-order-guard{margin:0}
.ew-mech-order-empty-inline{margin:0;padding:10px;border:1px dashed var(--dsw-alias-border-l2,#bac8bc);border-radius:4px;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-mech-order-geometry-group{display:flex;flex-direction:column;gap:3px}
.ew-mech-order-geometry-name{font-size:11px;font-weight:600;overflow-wrap:anywhere}
.ew-mech-order-summary-files{display:flex;flex-direction:column;gap:2px;align-items:flex-end}
.ew-mech-order-empty,.ew-mech-order-guard{margin:14px 12px;padding:12px;border:1px solid var(--dsw-alias-border-l2,#bac8bc);border-radius:6px}
.ew-mech-order-guard{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;border-color:var(--studio-amber-border,#F3D299);background:var(--studio-amber-soft,#FEF6E7)}
.ew-mech-order-guard p{margin:0}
.ew-mech-order-body{display:grid;grid-template-columns:minmax(0,2fr) minmax(230px,1fr);gap:10px;padding:10px 12px 14px;align-items:start}
.ew-mech-order-main,.ew-mech-order-side{display:flex;flex-direction:column;gap:8px;min-width:0}
.ew-mech-order-card{display:flex;flex-direction:column;gap:8px;min-width:0;padding:10px;border:1px solid var(--dsw-alias-border-l2,#bac8bc);border-radius:6px;background:var(--dsw-alias-bg-base,#fff)}
.ew-mech-order-card[data-kind=cnc]{border-color:color-mix(in srgb,#1f5673 40%,var(--dsw-alias-border-l2,#bac8bc))}
.ew-mech-order-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.ew-mech-order-card-head strong{display:flex;align-items:center;gap:6px;font-size:12px}
.ew-mech-order-step{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;background:#227a44;color:#fff;font-size:10px;font-weight:700}
.ew-mech-order-pill{font-size:10.5px;padding:1px 7px;border-radius:999px;background:var(--studio-soft,#EBF4EE);color:var(--studio-green,#1F6B43)}
.ew-mech-order-pill[data-state=loading]{background:var(--studio-amber-soft,#FEF6E7);color:var(--studio-amber,#B45309)}
.ew-mech-order-pill[data-state=error]{background:var(--studio-danger-soft,#FDE8E8);color:var(--studio-danger,#B42318)}
.ew-mech-order-row{display:flex;gap:8px;flex-wrap:wrap}
.ew-mech-order-row label,.ew-mech-order-grid label,.ew-mech-order-subsection{display:flex;flex-direction:column;gap:3px;min-width:0;font-size:11px;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-mech-order-grow{flex:1 1 180px}
.ew-mech-order input[type=text],.ew-mech-order input[type=number],.ew-mech-order select{width:100%;min-width:0;box-sizing:border-box;padding:4px 6px;border:1px solid var(--dsw-alias-border-l2,#bac8bc);border-radius:4px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1d2b21);font:inherit}
.ew-mech-order input[readonly]{background:color-mix(in srgb,currentColor 4%,transparent);font-family:ui-monospace,monospace;font-size:11px}
.ew-mech-order-geometry{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:5px;margin:0;padding:6px;border:1px solid var(--dsw-alias-border-l2,#d5dbd4);border-radius:4px;background:color-mix(in srgb,currentColor 3%,transparent);text-align:center}
.ew-mech-order-geometry div{display:flex;flex-direction:column;gap:2px;min-width:0}
.ew-mech-order-geometry dt{font-size:10px;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-mech-order-geometry dd{margin:0;font:600 11px/1.3 ui-monospace,monospace;overflow-wrap:anywhere}
.ew-mech-order-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.ew-mech-order-label{display:block;margin-bottom:3px;font-size:10.5px;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-mech-order-chips{display:flex;flex-wrap:wrap;gap:5px}
.ew-mech-order-chips button,.ew-mech-order-options button,.ew-mech-order-primary,.ew-mech-order-guard button,.ew-mech-order-success button{padding:2px 8px;border:1px solid var(--dsw-alias-border-l2,#bac8bc);border-radius:4px;background:var(--dsw-alias-bg-base,#fff);color:inherit;font:inherit;cursor:pointer}
.ew-mech-order-chips button[aria-pressed=true],.ew-mech-order-options button[aria-pressed=true]{border-color:color-mix(in srgb,#227a44 65%,var(--dsw-alias-border-l2,#bac8bc));background:color-mix(in srgb,#227a44 11%,transparent);color:color-mix(in srgb,#1e6a3b 80%,var(--dsw-alias-label-primary,#0f1115));font-weight:600}
.ew-mech-order-subsection{padding-top:8px;border-top:1px solid var(--dsw-alias-border-l2,#bac8bc)}
.ew-mech-order-muted{margin:0;font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-mech-order-processes{display:flex;flex-direction:column;gap:6px}
.ew-mech-order-process{padding:7px;border:1px solid var(--dsw-alias-border-l2,#d5dbd4);border-radius:4px;background:color-mix(in srgb,currentColor 2%,transparent)}
.ew-mech-order-process>label{display:flex;align-items:center;gap:6px;font-weight:600;cursor:pointer}
.ew-mech-order-options{display:flex;flex-wrap:wrap;gap:5px;margin:6px 0 0 20px}
.ew-mech-order-process>.ew-mech-order-muted{margin:5px 0 0 20px}
.ew-mech-order-submit{display:flex;flex-direction:column;gap:7px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l2,#bac8bc)}
.ew-mech-order-summary-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-bottom:7px;border-bottom:1px solid var(--dsw-alias-border-l2,#bac8bc)}
.ew-mech-order-summary-head strong{font-size:12px}
.ew-mech-order-service{padding:1px 6px;border-radius:3px;background:color-mix(in srgb,#227a44 12%,transparent);color:color-mix(in srgb,#1e6a3b 78%,var(--dsw-alias-label-primary,#0f1115));font-size:10px;font-weight:600;white-space:nowrap}
.ew-mech-order-service[data-kind=cnc]{background:color-mix(in srgb,#1f5673 12%,transparent);color:color-mix(in srgb,#1f5673 80%,var(--dsw-alias-label-primary,#0f1115))}
.ew-mech-order-summary-rows{display:flex;flex-direction:column;gap:6px;margin:0}
.ew-mech-order-summary-rows>div{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.ew-mech-order-summary-rows dt{flex-shrink:0;font-size:11px;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-mech-order-summary-rows dd{margin:0;min-width:0;text-align:right;font-size:11px;font-weight:500;overflow-wrap:anywhere}
.ew-mech-order-hint{margin:0;text-align:center;font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-mech-order-primary{width:100%;padding:7px 10px;border-color:color-mix(in srgb,#227a44 70%,transparent);background:color-mix(in srgb,#227a44 38%,var(--dsw-alias-label-primary,#0f1115));color:var(--dsw-alias-label-primary-inverted,#fff8e9);font-weight:600}
.ew-mech-order-primary:disabled{opacity:.55;cursor:default}
.ew-mech-order-success,.ew-mech-order-error{margin:0;font-size:11px;line-height:1.45;overflow-wrap:anywhere}
.ew-mech-order-success{color:color-mix(in srgb,#1e6a3b 78%,var(--dsw-alias-label-primary,#0f1115))}
.ew-mech-order-error{color:#b42318}
@container(max-width:580px){.ew-mech-order-body{grid-template-columns:1fr}.ew-mech-order-geometry{grid-template-columns:repeat(3,minmax(0,1fr))}.ew-mech-order-grid{grid-template-columns:1fr}}
.ew .ecad-pcb-review-marker{position:absolute;left:0;top:0;width:20px;height:20px;border:2px solid red;border-radius:50%;background:white;color:black;text-align:center;line-height:20px;}
`
