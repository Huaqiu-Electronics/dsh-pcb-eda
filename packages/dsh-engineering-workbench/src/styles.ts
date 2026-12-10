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
.ew-head{min-height:32px;padding-block:3px;padding-right:76px;background:#153f35;color:#faf3df;flex:none}
.ew-head span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:40%}.ew-head select,.ew-head button{background:#204d40;border-color:#739181;color:#fff5e2}.ew-head select{max-width:48%}
.ew button[aria-pressed=true]{background:#235642;color:#fff8e9;border-color:#386c53}
.ew-tools,.ew-files{font-size:12px;padding-block:5px}.ew-files label{max-width:100%}.ew-files select{max-width:min(240px,70cqw)}.ew-drawings{display:flex;flex:1 0 200px;min-height:200px;padding:6px;gap:5px}.ew-pane{display:flex;flex-direction:column;flex:1;min-width:0;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2,#bac8bc);border-radius:5px;overflow:hidden}.ew [hidden]{display:none!important}
.ew-stage{position:relative;flex:1;min-height:140px}.ew-surface{position:absolute;inset:0;overflow:hidden}.ew-message{position:absolute;inset:15px;display:grid;place-content:center;text-align:center;pointer-events:none}.ew-pane small,.ew-inspect small{padding:3px 8px}
.ew-selection-error{position:absolute;left:8px;bottom:8px;max-width:calc(100% - 16px);background:var(--dsw-alias-surface-l1,#fff);pointer-events:none}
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
