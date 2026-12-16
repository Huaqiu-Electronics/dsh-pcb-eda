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
.ew .ew-head .ew-review-launch{flex:none;white-space:nowrap;background:#eef6ed;color:#153f35;border-color:#adc6b5;font-weight:600}
.ew .ew-head .ew-review-launch:hover:not(:disabled){background:#dceedd}
.ew-review-actions{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:6px;margin-inline-start:auto}
@container(max-width:640px){.ew-review-actions{flex-basis:100%}}
@container(max-width:320px){.ew-review-actions{grid-auto-flow:row}}
.ew .ecad-pcb-review-markers{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:2}
.ew .ecad-pcb-review-marker{position:absolute;left:0;top:0;width:24px;height:24px;display:grid;place-content:center;border:2px solid #ffdb69;border-radius:50%;color:#fff;background:#411f28c9;box-shadow:0 0 0 1px #421c26;font:700 11px system-ui}
.ew .ecad-pcb-review-marker:empty{background:transparent}
.ew p.ew-review-feedback{margin:0;padding:6px 12px;font-size:12px;background:var(--dsw-alias-bg-layer-2,#eef2eb)}
.ew-review-switch{display:flex;flex:none;flex-wrap:wrap;align-items:center;gap:6px 12px;padding:8px 12px;background:var(--dsw-alias-bg-layer-2,#eef2eb);border-bottom:1px solid var(--dsw-alias-border-l2,#c9d0c5)}
.ew .ew-review-switch p{margin:0}.ew-review-switch button{overflow-wrap:anywhere}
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
.ew .ew-head .ew-project-more{
  flex:none;display:flex;align-items:center;justify-content:center;width:20px;padding:0;
  border:0;border-inline-start:1px solid color-mix(in srgb,currentColor 22%,transparent);
  border-radius:0 4px 4px 0;background:transparent;color:inherit;font-size:10px;line-height:1;
}
.ew .ew-head .ew-project-more:hover{background:color-mix(in srgb,currentColor 9%,transparent)}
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
     16px — every option bigger than the same option in the spotlight dialog. The
     metrics below are the spotlight's, so a project reads the same in both. */
  box-sizing:border-box;font-size:13px;line-height:1.5;
}
/* Not scoped to the header any more: the list lives in a portal outside it. */
.ew-project-menu li{display:flex;align-items:baseline;gap:8px;padding:5px 8px;border-radius:4px;cursor:pointer;white-space:nowrap}
.ew-project-menu li>strong{flex:none}
.ew-project-menu li>span{flex:1 1 auto;min-width:0;max-width:none;overflow:hidden;text-overflow:ellipsis;color:#5d7367;font-size:12px}
.ew-project-menu li:hover{background:color-mix(in srgb,#236045 8%,transparent)}
.ew-project-menu li[aria-selected=true]{background:color-mix(in srgb,#236045 15%,transparent)}
.ew-spotlight{
  width:min(560px,calc(100vw - 24px));margin:11vh auto auto;padding:10px 0 0;overflow:hidden;
  border:1px solid rgb(0 0 0 / .18);border-radius:12px;background:var(--dsw-alias-bg-layer-1,#faf8f1);
  color:var(--dsw-alias-label-primary,#213b30);box-shadow:0 28px 70px rgb(15 26 22 / .38);font:inherit;font-size:13px;
}
.ew-spotlight::backdrop{background:rgb(15 26 22 / .34);backdrop-filter:blur(6px)}
.ew-spotlight-title{margin:0 14px 6px;font-size:11px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:#6b7f72}
.ew-spotlight input{
  display:block;width:calc(100% - 28px);margin:0 14px 8px;padding:6px 2px;border:0;border-bottom:1px solid rgb(0 0 0 / .12);
  background:transparent;font:inherit;font-size:17px;color:inherit;outline:none;
}
.ew-spotlight-list{margin:0;padding:4px 6px 8px;list-style:none;max-height:min(46vh,340px);overflow:auto}
.ew-spotlight-list li{display:flex;align-items:baseline;gap:8px;padding:5px 8px;border-radius:6px;cursor:pointer}
.ew-spotlight-list li>strong{flex:none}
.ew-spotlight-list li>span{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#5d7367;font-size:12px}
.ew-spotlight-list li[aria-selected=true]{background:color-mix(in srgb,#236045 16%,transparent)}
.ew-spotlight-empty{padding:2px 16px 14px;color:#5d7367;font-size:12px}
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
