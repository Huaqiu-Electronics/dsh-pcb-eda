export const bomStyles = `
.ew-manufacture[data-manufacturing-tab=BOM] {
  --bom-line: var(--dsw-alias-border-l2,#cad4cd);
  --bom-surface: var(--dsw-alias-bg-layer-1,#faf8f2);
  --bom-head: var(--dsw-alias-bg-layer-2,#e7ece5);
  --bom-label: var(--dsw-alias-label-secondary,#506357);
  --bom-green: var(--dsw-alias-brand-primary,#236045);
}
.ew-manufacture[data-manufacturing-tab=BOM] .ew-prices {gap:0;padding:5px 0}
.ew-manufacture[data-manufacturing-tab=BOM] .ew-prices > div {padding:6px 10px}
.ew-manufacture[data-manufacturing-tab=BOM] .ew-prices > div+div {border-inline-start:1px solid var(--bom-line)}
.ew-bom-grid {min-width:0;min-height:155px;flex:1;display:flex;flex-direction:column;border-top:1px solid var(--bom-line)}
.ew-query-progress {display:flex;align-items:center;gap:6px;min-width:0;max-width:100%;font-size:12px;color:var(--bom-label)}
.ew-query-progress progress {flex:none;width:72px;height:6px;appearance:none;border:0;border-radius:3px;overflow:hidden;
  background:color-mix(in srgb,var(--bom-green) 16%,transparent)}
.ew-query-progress progress::-webkit-progress-bar {background:color-mix(in srgb,var(--bom-green) 16%,transparent)}
.ew-query-progress progress::-webkit-progress-value {background:var(--bom-green);border-radius:3px;transition:inline-size .2s ease}
.ew-query-progress progress::-moz-progress-bar {background:var(--bom-green);border-radius:3px}
.ew-query-progress-row {min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums}
.ew-bom-bar {display:flex;align-items:center;justify-content:space-between;gap:4px 12px;flex-wrap:wrap;padding:0 10px}
.ew-bom-filters,.ew-bom-search {display:flex;align-items:center;gap:6px;min-width:0}
.ew-bom-filters {flex-wrap:wrap;gap:2px}
.ew .ew-bom-filters button {
  padding:8px 6px 7px;background:transparent;border:0;border-radius:0;
  border-bottom:2px solid transparent;color:var(--bom-label);white-space:nowrap;font-size:12px;
}
.ew .ew-bom-filters button[aria-pressed=true] {border-bottom-color:var(--bom-green);color:var(--bom-green);font-weight:600}
.ew-bom-filters span {font-variant-numeric:tabular-nums}
.ew-bom-search {margin-inline-start:auto;padding-block:4px}
.ew .ew-bom-search input {width:min(16em,56cqw);min-width:0;font-size:12px}
.ew .ew-bom-search button {flex:none;color:var(--bom-green);font-size:12px;font-weight:600;white-space:nowrap}
.ew-bom-add {
  display:grid;grid-template-columns:repeat(auto-fit,minmax(min(9em,100%),1fr));gap:8px;
  margin:5px 10px 8px;padding:10px;border:1px solid var(--bom-line);border-radius:5px;background:var(--bom-surface);
}
.ew-bom-add label,.ew-bom-edit label {display:grid;gap:3px;min-width:0;color:var(--bom-label);font-size:12px}
.ew-bom-add label input,.ew-bom-edit input,.ew-bom-part-search input {width:100%;min-width:0;color:var(--dsw-alias-label-primary,currentColor)}
.ew-bom-description {grid-column:1/-1}
.ew-bom-description textarea {min-width:0;width:100%;border:1px solid var(--bom-line);border-radius:4px;padding:4px 8px;
  font:inherit;color:var(--dsw-alias-label-primary,currentColor);background:var(--bom-surface);resize:vertical}
.ew-bom-add [role=alert],.ew-bom-edit [role=alert] {grid-column:1/-1;color:var(--dsw-alias-label-primary,currentColor)}
.ew-bom-add-actions {grid-column:1/-1;display:flex;justify-content:flex-end;gap:6px}
.ew .ew-bom-add-actions button[type=submit] {background:#235642;border-color:#386c53;color:#fff8e9}
.ew-bom-scroll {min-width:0;min-height:80px;flex:1;overflow:auto;overscroll-behavior:contain}
.ew .ew-bom-table {width:100%;min-width:720px;border-collapse:separate;border-spacing:0;table-layout:fixed;font-size:11px;line-height:1.35}
.ew-bom-refs {width:11%}
.ew-bom-material {width:22%}
.ew-bom-match {width:24%}
.ew-bom-usage {width:11%}
.ew-bom-offer {width:14%}
.ew-bom-result {width:18%}
.ew-bom-table thead {position:sticky;top:0;z-index:2}
.ew .ew-bom-table th,.ew .ew-bom-table td {padding:5px 7px;border-inline-end:1px solid var(--bom-line);border-bottom:1px solid var(--bom-line);vertical-align:top}
.ew .ew-bom-table th {position:static;background:var(--bom-head);font-weight:600;text-align:start}
.ew .ew-bom-table thead th {border-top:1px solid var(--bom-line)}
.ew .ew-bom-section th {padding-block:5px;background:var(--bom-surface);color:var(--bom-green)}
.ew-bom-table td {font-variant-numeric:tabular-nums}
.ew-bom-table tr[data-bom-row] td:nth-child(n+3) {background:color-mix(in srgb,var(--bom-green) 4%,transparent)}
.ew .ew-bom-table tr[data-bom-row]:hover {background:color-mix(in srgb,currentColor 5%,transparent)}
.ew .ew-bom-table tr[data-selected=true] {background:color-mix(in srgb,#769f87 26%,var(--bom-surface));box-shadow:inset 3px 0 #c58c60}
.ew .ew-bom-table tr[data-matching] {background:color-mix(in srgb,var(--bom-green) 10%,var(--bom-surface))}
.ew .ew-bom-table tr[data-matching] td:first-child {box-shadow:inset 3px 0 var(--bom-green)}
.ew-bom-details {display:grid;gap:2px;margin:0;min-width:0}
.ew-bom-details > div {display:flex;align-items:baseline;gap:4px;min-width:0}
.ew-bom-details dt {flex:none;white-space:nowrap;color:var(--bom-label)}
.ew-bom-details dd,.ew-bom-clip,.ew-bom-result-text>* {min-width:0;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ew-bom-cell-head {display:flex;align-items:center;gap:4px;min-height:18px;margin-bottom:2px}
.ew-bom-cell-head>:first-child {flex:1;min-width:0}
.ew .ew-bom-table button.ew-bom-ref {border:0;border-radius:0;padding:0;background:transparent;font:inherit;text-align:start}
.ew-bom-dnp {display:inline-block;padding:1px 4px;border-radius:3px;font-size:10px;font-weight:600;
  color:var(--bom-label);background:var(--bom-head);border:1px solid var(--bom-line)}
.ew-bom-ref:hover {text-decoration:underline}
.ew .ew-bom-table button.ew-bom-inline {flex:none;line-height:1.15;padding:2px 4px;font-size:10px;color:var(--bom-green);white-space:nowrap}
.ew .ew-bom-table .ew-bom-confirm {margin-inline-start:5px}
.ew-bom-empty,.ew .ew-bom-table td small {color:var(--bom-label);font-size:inherit}
.ew-bom-status {display:inline-block;font-weight:600;margin-bottom:3px}
.ew-bom-status::before {content:'';display:inline-block;vertical-align:1px;margin-right:5px;width:5px;height:5px;border-radius:50%;background:currentColor;opacity:.5}
.ew-bom-status[data-state=Matched]::before, .ew-bom-status[data-state=Quoted]::before {background:#4da478;opacity:1}
.ew-bom-status:is([data-state=PendingConfirmation],[data-state=Unquoted],[data-state=SearchFailed])::before {background:#c48c48;opacity:1}
.ew-bom-dialog {
  width:min(520px,calc(100vw - 24px));max-height:calc(100vh - 32px);overflow:auto;
  border:1px solid var(--bom-line);border-radius:8px;background:var(--bom-surface);
  color:var(--dsw-alias-label-primary,#213b30);padding:12px;box-shadow:0 12px 40px rgb(0 0 0 / .24);
}
.ew-bom-dialog::backdrop {background:rgb(15 26 22 / .4)}
.ew-bom-dialog-title {display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 10px}
.ew-bom-dialog-title h3 {margin:0;font-size:14px;overflow-wrap:anywhere}
.ew-bom-edit {display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(min(11em,100%),1fr))}
.ew-bom-edit label:only-of-type {grid-column:1/-1}
.ew-bom-part-search {display:flex;gap:6px}
.ew-bom-part-search button {flex:none}
.ew-bom-search-results {list-style:none;padding:0;margin:8px 0 0}
.ew-bom-search-results li {display:flex;align-items:center;gap:8px;border-top:1px solid var(--bom-line);padding:6px 0}
.ew-bom-search-results button {flex:none}
.ew-bom-result-text {flex:1;min-width:0;display:grid}
.ew-bom-result-text small {color:var(--bom-label)}
`
