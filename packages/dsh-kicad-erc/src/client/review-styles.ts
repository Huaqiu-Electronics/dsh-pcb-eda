export const reviewStyles = `
  .hq-erc-review {
    --erc-surface: var(--dsw-alias-bg-layer-1, #fff);
    --erc-base: var(--dsw-alias-bg-base, #fff);
    --erc-line: var(--dsw-alias-border-l2, #d9e2dd);
    --erc-muted: var(--dsw-alias-label-secondary, #52655b);
    --erc-accent: var(--dsw-alias-link, #25664e);
    --erc-tint: color-mix(in srgb, var(--erc-accent) 9%, var(--erc-base));
    margin: 16px 0;
    overflow: hidden;
    border: 1px solid var(--erc-line);
    border-radius: 14px;
    background: var(--erc-base);
    color: var(--dsw-alias-label-primary, #20352a);
    font-size: 13px;
    line-height: 1.5;
  }
  .hq-erc-review .erc-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 16px;
    background: var(--erc-tint);
    border-bottom: 1px solid var(--erc-line);
  }
  .hq-erc-review .erc-header > div { min-width: 0; }
  .hq-erc-review .erc-header h3 { margin: 0; font-size: 16px; font-weight: 700; }
  .hq-erc-review .erc-header p {
    margin: 2px 0 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--erc-muted);
  }
  .hq-erc-review .erc-total {
    flex-shrink: 0;
    padding: 2px 9px;
    border: 1px solid var(--erc-line);
    border-radius: 999px;
    background: var(--erc-base);
    font-variant-numeric: tabular-nums;
  }
  .hq-erc-review button { color: inherit; font: inherit; cursor: pointer; }
  .hq-erc-review button:focus-visible { outline: 2px solid var(--erc-accent); outline-offset: -2px; }
  .hq-erc-review .erc-filters, .hq-erc-review .erc-targets { display: flex; flex-wrap: wrap; gap: 6px; }
  .hq-erc-review .erc-filters { padding: 10px 12px; }
  .hq-erc-review .erc-filters button, .hq-erc-review .erc-targets button {
    min-height: 28px;
    padding: 2px 8px;
    border: 1px solid var(--erc-line);
    border-radius: 7px;
    background: var(--erc-base);
    font-size: 12px;
  }
  .hq-erc-review .erc-filters button span, .hq-erc-review .erc-targets button span { color: var(--erc-muted); }
  .hq-erc-review .erc-filters button:hover, .hq-erc-review .erc-targets button:hover,
  .hq-erc-review .erc-filters button[aria-pressed=true], .hq-erc-review .erc-targets button[aria-pressed=true] {
    border-color: var(--erc-accent);
    background: var(--erc-tint);
  }
  .hq-erc-review .erc-findings { display: grid; gap: 7px; margin: 0; padding: 0 12px 12px; list-style: none; }
  .hq-erc-review .erc-finding { margin: 0; border: 1px solid var(--erc-line); border-radius: 9px; background: var(--erc-surface); }
  .hq-erc-review .erc-finding[data-selected=true] {
    border-color: var(--erc-accent);
    box-shadow: inset 3px 0 var(--erc-accent);
  }
  .hq-erc-review .erc-row { display: flex; align-items: stretch; }
  .hq-erc-review .erc-finding-button {
    display: grid;
    flex: 1;
    min-width: 0;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 2px 10px;
    padding: 8px 10px 8px 12px;
    border: 0;
    border-radius: 8px 0 0 8px;
    background: transparent;
    text-align: left;
  }
  .hq-erc-review :is(.erc-finding-button, .erc-details-toggle):hover { background: var(--erc-tint); }
  .hq-erc-review .erc-row-labels { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; grid-column: 1; font-size: 11px; }
  .hq-erc-review .erc-finding-title { grid-column: 1; font-weight: 650; overflow-wrap: anywhere; }
  .hq-erc-review .erc-severity { padding: 0 5px; border-radius: 4px; background: var(--erc-tint); }
  .hq-erc-review .erc-severity[data-level=high] { background: color-mix(in srgb, #c74c40 17%, var(--erc-base)); }
  .hq-erc-review .erc-severity[data-level=medium] { background: color-mix(in srgb, #c38a25 19%, var(--erc-base)); }
  .hq-erc-review .erc-status { color: var(--erc-muted); }
  .hq-erc-review .erc-locate-label { grid-column: 2; grid-row: 1 / 3; color: var(--erc-accent); white-space: nowrap; font-size: 12px; }
  .hq-erc-review .erc-details-toggle {
    width: 32px;
    flex: 0 0 32px;
    border: 0;
    border-radius: 0 8px 8px 0;
    background: transparent;
    color: var(--erc-muted);
  }
  .hq-erc-review .erc-details-toggle span {
    display: inline-block;
    width: 7px;
    height: 7px;
    border-right: 1.5px solid currentColor;
    border-bottom: 1.5px solid currentColor;
    transform: translateY(-2px) rotate(45deg);
  }
  .hq-erc-review .erc-details-toggle[aria-expanded=true] span { transform: translateY(2px) rotate(225deg); }
  .hq-erc-review .erc-details { display: grid; gap: 6px; padding: 8px 12px 10px; border-top: 1px solid var(--erc-line); }
  .hq-erc-review .erc-details p { margin: 0; overflow-wrap: anywhere; }
  .hq-erc-review .erc-details strong { margin-right: 4px; }
  .hq-erc-review .erc-targets { margin-top: 3px; }
  .hq-erc-review .erc-unresolved, .hq-erc-review .erc-feedback, .hq-erc-review .erc-empty { color: var(--erc-muted); font-size: 12px; }
  .hq-erc-review .erc-empty { margin: 0; padding: 8px 16px 14px; }
  .hq-erc-review .erc-feedback { padding: 5px 8px; border-left: 2px solid var(--dsw-alias-state-warn-label, #ad6721); }
`
