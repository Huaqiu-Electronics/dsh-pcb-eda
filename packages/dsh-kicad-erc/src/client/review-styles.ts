export const reviewStyles = `
  .hq-erc-review {
    --erc-surface: var(--dsw-alias-bg-layer-1, #fff);
    --erc-line: var(--dsw-alias-border-l2, #d9e2dd);
    --erc-muted: var(--dsw-alias-label-secondary, #52655b);
    --erc-accent: var(--dsw-alias-link, #25664e);
    --erc-frame: color-mix(in srgb, var(--erc-accent) 28%, var(--erc-line));
    --erc-header-bg: color-mix(in srgb, var(--erc-accent) 11%, var(--erc-surface));
    --erc-hover: color-mix(in srgb, var(--erc-accent) 6%, var(--erc-surface));
    --erc-selected: color-mix(in srgb, var(--erc-accent) 8%, var(--erc-surface));
    margin: 28px 0 20px;
    overflow: hidden;
    border: 1px solid var(--erc-frame);
    border-top: 3px solid var(--erc-accent);
    border-radius: 12px;
    background: var(--erc-surface);
    box-shadow: 0 4px 16px rgb(21 47 37 / 9%);
    color: var(--dsw-alias-label-primary, #20352a);
    font-size: 13px;
    line-height: 1.55;
  }
  .hq-erc-review button { color: inherit; font: inherit; cursor: pointer; }
  .hq-erc-review button:focus-visible { outline: 2px solid var(--erc-accent); outline-offset: -2px; }
  .hq-erc-review .erc-header {
    padding: 15px 18px 13px;
    background: var(--erc-header-bg);
    border-bottom: 1px solid var(--erc-frame);
  }
  .hq-erc-review .erc-heading {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 2px 12px;
  }
  .hq-erc-review .erc-heading h3 { margin: 0; font-size: 18px; font-weight: 650; }
  .hq-erc-review .erc-filename {
    min-width: 0;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--erc-muted);
    font-size: 12px;
  }
  .hq-erc-review .erc-instruction {
    margin: 5px 0 0;
    color: var(--erc-muted);
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  .hq-erc-review .erc-filters {
    display: flex;
    flex-wrap: wrap;
    gap: 0 16px;
    padding: 0 18px;
    border-bottom: 1px solid var(--erc-line);
  }
  .hq-erc-review .erc-filters button {
    display: inline-flex;
    align-items: baseline;
    gap: 5px;
    min-height: 35px;
    padding: 6px 1px;
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--erc-muted);
    white-space: nowrap;
  }
  .hq-erc-review .erc-filters button:hover { color: var(--erc-accent); }
  .hq-erc-review .erc-filters button[aria-pressed=true] {
    border-bottom-color: var(--erc-accent);
    color: var(--erc-accent);
    font-weight: 600;
  }
  .hq-erc-review .erc-filters button span { font-size: 11px; font-variant-numeric: tabular-nums; }
  .hq-erc-review .erc-findings { margin: 0; padding: 0; list-style: none; }
  .hq-erc-review .erc-finding { margin: 0; }
  .hq-erc-review .erc-finding + .erc-finding { border-top: 1px solid var(--erc-line); }
  .hq-erc-review .erc-finding[data-selected=true] {
    background: var(--erc-selected);
    box-shadow: inset 2px 0 var(--erc-accent);
  }
  .hq-erc-review .erc-finding-button {
    display: grid;
    width: 100%;
    grid-template-columns: 8px minmax(0, 1fr);
    gap: 10px;
    padding: 10px 18px;
    border: 0;
    background: transparent;
    text-align: left;
  }
  .hq-erc-review .erc-finding-button:is(:hover, :focus-visible) { background: var(--erc-hover); }
  .hq-erc-review .erc-finding-button:is(:hover, :focus-visible) .erc-finding-title {
    color: var(--erc-accent);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .hq-erc-review .erc-finding-body { display: grid; gap: 2px; min-width: 0; }
  .hq-erc-review .erc-finding-title { font-size: 14px; font-weight: 600; overflow-wrap: anywhere; text-wrap: pretty; }
  .hq-erc-review .erc-metadata { color: var(--erc-muted); font-size: 11px; }
  .hq-erc-review .erc-metadata span { margin: 0 2px; }
  .hq-erc-review .erc-severity-dot {
    width: 6px;
    height: 6px;
    margin-top: 8px;
    border-radius: 50%;
    background: #738980;
  }
  .hq-erc-review .erc-severity-dot[data-level=high] { background: #b8544c; }
  .hq-erc-review .erc-severity-dot[data-level=medium] { background: #ae813e; }
  .hq-erc-review .erc-details {
    display: grid;
    gap: 10px;
    padding: 1px 18px 14px 36px;
  }
  .hq-erc-review .erc-explanation {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 6px 10px;
    margin: 0;
  }
  .hq-erc-review .erc-explanation dt { color: var(--erc-muted); font-size: 12px; font-weight: 600; }
  .hq-erc-review .erc-explanation dd { margin: 0; overflow-wrap: anywhere; }
  .hq-erc-review .erc-targets { display: flex; flex-wrap: wrap; gap: 6px; }
  .hq-erc-review .erc-targets button {
    max-width: 100%;
    min-height: 27px;
    padding: 2px 8px;
    border: 1px solid var(--erc-line);
    border-radius: 5px;
    background: var(--erc-surface);
    font: 12px/1.4 ui-monospace, Consolas, monospace;
    overflow-wrap: anywhere;
  }
  .hq-erc-review .erc-targets button:hover, .hq-erc-review .erc-targets button[aria-pressed=true] {
    border-color: var(--erc-accent);
    color: var(--erc-accent);
  }
  .hq-erc-review .erc-unresolved, .hq-erc-review .erc-feedback, .hq-erc-review .erc-empty {
    margin: 0;
    color: var(--erc-muted);
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  .hq-erc-review .erc-empty { padding: 10px 18px 16px; }
  .hq-erc-review .erc-feedback { padding: 4px 8px; border-left: 2px solid var(--dsw-alias-state-warn-label, #ad6721); }
`
