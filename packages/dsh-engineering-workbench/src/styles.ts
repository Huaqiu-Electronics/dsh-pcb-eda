import { bomStyles } from './bom-styles'

export const styles = `
.ew-model{margin:0 6px 6px;min-height:180px}.ew-model-info{overflow-wrap:anywhere}.ew-model-picker{position:relative;cursor:pointer;padding:4px 8px;border:1px solid var(--dsw-alias-border-l2,#abbcac);border-radius:4px}.ew-model-picker input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}.ew-model-picker:focus-within{outline:2px solid #bf845d;outline-offset:1px}
.ew-file-control{display:inline-flex;flex-wrap:wrap;align-items:center;gap:4px;max-width:100%}.ew-files .ew-preview-toggle{padding:3px 6px;font-size:12px}
.ew .ew-content[data-preview=false]{min-height:0}.ew .ew-content[data-preview=false] .ew-inspect{flex:1;width:auto;max-height:none}.ew .ew-content[data-preview=false] .ew-main{min-height:0}
.ew-content{display:flex;flex:1;flex-direction:column;min-height:260px}.ew-content .ew-main{min-width:0}
@container(min-width:800px){.ew-content{flex-direction:row}.ew-content .ew-inspect{width:230px;max-height:100%;border-left:1px solid var(--dsw-alias-border-l2,#c4cabb)}}
.ew{container-type:inline-size;box-sizing:border-box;height:100%;min-height:0;display:flex;flex-direction:column;overflow:auto;background:var(--dsw-alias-bg-layer-1,#f7f4ed);color:var(--dsw-alias-label-primary,#213b30);font-size:13px;line-height:1.5;font-family:inherit}
.ew-main{display:flex;flex:1;min-height:220px}.ew-main[data-manufacture=true] .ew-drawings{order:2;flex:1;min-width:0}.ew-manufacture{min-width:0}.ew *{box-sizing:border-box}.ew p{margin:12px}.ew button,.ew select,.ew input{font:inherit;color:inherit}
.ew button,.ew select,.ew input:not([type=checkbox]){background:var(--dsw-alias-bg-layer-1,#faf8f1);border:1px solid var(--dsw-alias-border-l2,#abbcac);border-radius:4px;padding:4px 8px}
.ew button{cursor:pointer}.ew button:disabled{opacity:.45;cursor:default}.ew :focus-visible{outline:2px solid #bf845d;outline-offset:1px}
.ew-head,.ew-tools,.ew-files,.ew-inspect header,.ew-manufacture header,.ew-manufacture footer{display:flex;align-items:center;gap:8px;padding:8px 12px;flex-wrap:wrap}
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
.ew-project-menu li:hover{background:color-mix(in srgb,#236045 8%,transparent)}
.ew-project-menu li[aria-selected=true]{background:color-mix(in srgb,#236045 15%,transparent)}
/* A file on disk is not a workspace project: separate it from the list. */
.ew-project-menu li.ew-project-browse-option{
  margin-top:3px;padding-top:7px;border-top:1px solid var(--dsw-alias-border-l2,#abbcac);
  border-radius:0 0 4px 4px;
}
.ew-project-menu li.ew-project-browse-option>strong,.ew-project-menu li.ew-project-browse-option>.ew-browse-icon{color:#235642}
.ew button[aria-pressed=true]{background:#235642;color:#fff8e9;border-color:#386c53}
.ew-tools,.ew-files{font-size:12px;padding-block:5px}.ew-files label{max-width:100%}.ew-files select{max-width:min(240px,70cqw)}.ew-drawings{display:flex;flex:1 0 200px;min-height:200px;padding:6px;gap:5px}.ew-pane{display:flex;flex-direction:column;flex:1;min-width:0;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2,#bac8bc);border-radius:5px;overflow:hidden}.ew [hidden]{display:none!important}
.ew-stage{position:relative;flex:1;min-height:140px}.ew-surface{position:absolute;inset:0;overflow:hidden}.ew-message{position:absolute;inset:15px;display:grid;place-content:center;text-align:center;pointer-events:none}.ew-pane small,.ew-inspect small{padding:3px 8px}
.ew-inspect{padding:0 0 8px;border-top:1px solid var(--dsw-alias-border-l2,#c4cabb);max-height:32%;overflow:auto;flex:none}.ew-inspect input:not([type=checkbox]){width:130px}.ew-details,.ew-inspect>label{padding:2px 12px}.ew-details details span{display:inline-block;margin:2px 10px 2px 0}
.ew-manufacture{display:flex;flex:1;min-height:180px;flex-direction:column}.ew-manufacture header{justify-content:space-between}.ew-table-wrap{overflow:auto;flex:1}
.ew table{border-collapse:collapse;width:100%;text-align:left;font-size:12px}.ew th,.ew td{padding:6px 10px;border-bottom:1px solid var(--dsw-alias-border-l2,#c9d0c5)}.ew th{position:sticky;top:0;background:var(--dsw-alias-bg-layer-2,#e4e9de)}.ew tr[data-selected=true]{box-shadow:inset 3px 0 #ca906a;background:var(--dsw-alias-button-primary-dimmed)}
@container(max-width:580px){.ew-main[data-manufacture=true]{flex-direction:column-reverse;min-height:440px}.ew-drawings[data-review=true]{flex-direction:column;min-height:310px}.ew-head{padding-right:68px}.ew-tools,.ew-files{gap:4px}}
.ew[data-view=manufacture] .ew-main{flex-direction:column;min-height:0}
.ew[data-view=manufacture] .ew-drawings{flex:0 1 26%;min-height:140px}
.ew-manufacture{flex:1 1 300px;min-height:220px;overflow:auto}
.ew-pricing input{width:6em}.ew-manufacture .ew-pricing{justify-content:flex-start}
.ew-prices{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:8px 12px;margin:0;border-block:1px solid var(--dsw-alias-border-l2,#bac8bc)}
.ew-prices dt,.ew-manufacture td small{font-size:12px}.ew-prices dd{margin:2px 0;font-weight:600;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
/* Direct order cards: the same three-cell summary, each cell carrying its own order action. */
.ew-price-card{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:8px;row-gap:4px;align-content:start;min-width:0}
.ew-price-card>dt{grid-column:1;display:flex;align-items:center;gap:5px;min-width:0;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-price-card>dt>span:last-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ew-price-card[data-kind=bom]>dt{justify-content:space-between}
.ew-price-card[data-kind=bom]>dt>span:first-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ew-price-badge{flex:none;font-size:10px;font-weight:600;letter-spacing:.3px;padding:0 5px;border:1px solid var(--dsw-alias-border-l2,#bac8bc);border-radius:3px;color:var(--dsw-alias-label-secondary,#5b6f63);background:color-mix(in srgb,currentColor 6%,transparent)}
.ew-price-badge[data-kind=pcb]{color:#235642;border-color:#7fae92;background:color-mix(in srgb,#235642 8%,transparent)}
.ew-price-badge[data-kind=smt]{color:#2f5fbe;border-color:#93b4e8;background:color-mix(in srgb,#2f5fbe 7%,transparent)}
.ew-price-card>dd{margin:0;font-weight:600;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.ew-price-card>dd.ew-price-total{grid-column:1/-1;font-size:14px}
.ew-price-card>dd.ew-price-quote{grid-column:2;grid-row:1;align-self:start;max-width:11em;font-size:12px;text-align:end}
.ew-price-card>small{grid-column:1/-1;min-width:0;font-size:11px;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-price-card>small.ew-price-meta{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,monospace;font-size:10.5px}
.ew .ew-price-hint{grid-column:1/-1;margin:0;font-size:11px;line-height:1.4;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-price-params{position:relative;grid-column:1/-1;min-width:0}
.ew-price-factcue{display:inline-flex;align-items:center;gap:3px;font-size:11px;color:#235642;cursor:default;border-bottom:1px dotted color-mix(in srgb,#235642 45%,transparent);outline:none}
.ew-price-factcue::before{content:'ⓘ';font-size:11px}
.ew-price-factcue:focus-visible{outline:2px solid #bf845d;outline-offset:1px}
.ew-price-popover{display:none;position:absolute;inset-inline:0;top:calc(100% + 4px);z-index:10;min-width:min(300px,72cqw);padding:8px;border:1px solid var(--dsw-alias-border-l2,#bac8bc);border-radius:6px;background:var(--dsw-alias-bg-layer-1,#faf8f1);color:var(--dsw-alias-label-primary,#213b30);box-shadow:0 8px 24px rgb(15 26 22 / .18)}
.ew-price-params:hover .ew-price-popover,.ew-price-params:focus-within .ew-price-popover{display:block}
.ew-price-popover strong{display:block;margin-bottom:5px;font-size:11px}
.ew-price-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(84px,1fr));gap:4px}
.ew-price-facts>div{display:grid;gap:1px;min-width:0;padding:3px 5px;border:1px solid var(--dsw-alias-border-l2,#d5dbd4);border-radius:4px;background:color-mix(in srgb,currentColor 3%,transparent)}
.ew-price-facts small{font-size:10px;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-price-facts span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,monospace;font-size:11px;font-weight:600}
.ew .ew-price-order{grid-column:1/-1;width:100%;margin-top:2px;padding:5px 8px;border-color:#386c53;border-radius:4px;background:#235642;color:#fff8e9;font-size:12px;font-weight:600}
.ew .ew-price-order:hover:not(:disabled){background:#1c4736}
.ew .ew-order-placed{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0;padding:5px 12px;border-bottom:1px solid var(--dsw-alias-border-l2,#bac8bc);font-size:12px;color:#235642}
.ew .ew-order-placed button{padding:2px 7px;font-size:11.5px}
.ew-order-dialog{width:min(420px,calc(100vw - 24px));max-width:calc(100vw - 24px);padding:0;border:1px solid var(--dsw-alias-border-l2,#bac8bc);border-radius:8px;background:var(--dsw-alias-bg-layer-1,#faf8f1);color:var(--dsw-alias-label-primary,#213b30);box-shadow:0 12px 40px rgb(0 0 0 / .24);font-size:13px}
.ew-order-dialog::backdrop{background:rgb(15 26 22 / .4)}
.ew-order-dialog-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-bottom:1px solid var(--dsw-alias-border-l2,#d5dbd4)}
.ew-order-dialog-head h3{display:flex;align-items:center;gap:7px;margin:0;font-size:14px;font-weight:600}
.ew-order-dot{flex:none;width:8px;height:8px;border-radius:50%;background:#235642}
.ew-order-dialog[data-kind=smt] .ew-order-dot{background:#2f5fbe}
.ew .ew-order-close{flex:none;padding:0 4px;border:0;background:transparent;font-size:16px;line-height:1;color:inherit;opacity:.6}
.ew-order-dialog-body{display:grid;gap:8px;padding:12px}
.ew-order-summary{display:grid;gap:5px;margin:0;padding:9px 10px;border:1px solid var(--dsw-alias-border-l2,#d5dbd4);border-radius:6px;background:color-mix(in srgb,currentColor 3%,transparent)}
.ew-order-summary>div{display:flex;align-items:baseline;justify-content:space-between;gap:12px;min-width:0}
.ew-order-summary dt{flex:none;font-size:12px;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew-order-summary dd{min-width:0;margin:0;font-size:12px;font-weight:500;text-align:end;overflow-wrap:anywhere}
.ew-order-summary-total{padding-top:6px;border-top:1px solid var(--dsw-alias-border-l2,#d5dbd4)}
.ew-order-summary-total dd{font-weight:700}
.ew .ew-order-dialog-desc{margin:0;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary,#5b6f63)}
.ew .ew-order-dialog-warn{margin:0;padding:6px 8px;border-radius:4px;background:color-mix(in srgb,#c48c48 14%,transparent);color:#8a5a1c;font-size:11.5px;line-height:1.45}
.ew .ew-order-dialog-error{margin:0;color:#b42318;font-size:11.5px;line-height:1.45;overflow-wrap:anywhere}
.ew-order-dialog-actions{display:flex;justify-content:flex-end;gap:8px;padding:10px 12px;border-top:1px solid var(--dsw-alias-border-l2,#d5dbd4);background:color-mix(in srgb,currentColor 3%,transparent)}
.ew .ew-order-submit{padding:5px 12px;border-color:#386c53;background:#235642;color:#fff8e9;font-weight:600}
.ew .ew-order-submit:hover:not(:disabled){background:#1c4736}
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
`
