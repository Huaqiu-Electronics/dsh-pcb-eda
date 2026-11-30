export const bomStyles = `
.ew-manufacture[data-manufacturing-tab=BOM] {
  --bom-line: var(--dsw-alias-border-l2,#bac8bc);
  --bom-surface: var(--dsw-alias-bg-layer-1,#faf8f2);
  --bom-head: var(--dsw-alias-bg-layer-2,#e7ece5);
  --bom-accent: var(--dsw-alias-label-primary,currentColor);
}
.ew-manufacture[data-manufacturing-tab=BOM] .ew-prices {gap:0;padding:5px 0}
.ew-manufacture[data-manufacturing-tab=BOM] .ew-prices div {padding:1px 12px}
.ew-manufacture[data-manufacturing-tab=BOM] .ew-prices div+div {border-inline-start:1px solid var(--bom-line)}
.ew-bom-grid {min-width:0;min-height:155px;flex:1;display:flex;flex-direction:column}
.ew-bom-bar {display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 10px;border-bottom:1px solid var(--bom-line)}
.ew-bom-bar>span {font-size:11px;font-variant-numeric:tabular-nums;opacity:.78}
.ew-bom-bar input {margin-inline-start:auto;width:min(15em,46cqw);min-width:8em}
.ew-bom-bar input,.ew-bom-bar button {font-size:12px}
.ew-bom-scroll {min-width:0;min-height:80px;flex:1;overflow:auto;overscroll-behavior:contain}
.ew .ew-bom-table {border-collapse:separate;border-spacing:0;table-layout:fixed;font-size:12px;line-height:1.35}
.ew-bom-table thead {position:sticky;top:0;z-index:2}
.ew .ew-bom-table th,.ew .ew-bom-table td {padding:0 8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-inline-end:1px solid var(--bom-line);border-bottom:1px solid var(--bom-line);vertical-align:middle}
.ew .ew-bom-table th {position:relative;top:auto;background:var(--bom-head);font-weight:600;text-align:start;user-select:none}
.ew .ew-bom-groups th {height:21px;font-size:11px;background:var(--bom-surface);color:var(--bom-accent);box-shadow:inset 0 2px #588572}
.ew .ew-bom-groups th[data-group=采购方案] {box-shadow:inset 0 2px #b8855b}
.ew .ew-bom-table th[scope=col] {height:27px;padding:0}
.ew-bom-heading {display:block;overflow:hidden;text-overflow:ellipsis;padding:5px 8px;cursor:grab}
.ew-bom-heading:active {cursor:grabbing}
.ew-bom-resize {position:absolute;top:0;bottom:0;right:0;width:9px;touch-action:none;cursor:col-resize}
.ew-bom-resize::after {content:'';position:absolute;right:0;top:20%;bottom:20%;width:2px;background:var(--bom-line)}
.ew-bom-resize:is(:hover,:focus-visible,:active)::after,.ew-bom-table th[data-drop]::before {background:#c98e5d}
.ew-bom-table th[data-drop]::before {content:'';position:absolute;inset:0 auto 0 0;width:3px}
.ew-bom-table th[data-drop=after]::before {left:auto;right:0}
.ew .ew-bom-table td {height:27px;font-variant-numeric:tabular-nums}
.ew-bom-table tbody tr:nth-child(even) {background:color-mix(in srgb,currentColor 3%,transparent)}
.ew-bom-table tbody tr:hover {background:color-mix(in srgb,currentColor 8%,transparent)}
.ew .ew-bom-table tbody tr[data-selected=true] {background:color-mix(in srgb,#769f87 26%,var(--bom-surface));box-shadow:none}
.ew-bom-table tr[data-selected=true] td:first-child {box-shadow:inset 3px 0 #c58c60}
.ew-bom-table td:is([data-col=qty],[data-col=stock],[data-col=moq],[data-col=unit],[data-col=batch]) {text-align:end}
.ew .ew-bom-table button.ew-bom-ref,.ew .ew-bom-table td select {display:block;width:100%;font:inherit;text-align:start;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border:0;border-radius:0;padding:2px 0;background:transparent}
.ew .ew-bom-table td select option {background:var(--bom-surface);color:var(--bom-accent)}
.ew-bom-ref:hover {text-decoration:underline}
.ew-bom-empty {opacity:.45}
.ew-bom-status::before {content:'';display:inline-block;vertical-align:1px;margin-right:5px;width:5px;height:5px;border-radius:50%;background:currentColor;opacity:.5}
.ew-bom-status[data-state=已匹配]::before {background:#4da478;opacity:1}
.ew-bom-status:is([data-state=待确认],[data-state=未报价],[data-state=查询失败])::before {background:#c48c48;opacity:1}
`
