window.__ModuleLoader__.load({
  id: "@huaqiu/dsh-green-workbench",
  factory(require) {
    const { createElement } = require("react");

    function huaqiuLogo({ size }) {
      return createElement("svg", {
        "aria-hidden": true,
        width: size,
        height: size,
        viewBox: "0 0 974.25 974.25",
        fill: "#c7000b",
        fillRule: "evenodd",
        style: { display: "block" }
      },
        createElement("path", { d: "M865.67,758.67a107,107,0,1,0,107,107A107,107,0,0,0,865.67,758.67Z" }),
        createElement("path", { d: "M744.11,0h-514C103.56,0,0,103.56,0,230.14v514C0,870.69,103.56,974.25,230.14,974.25h514c3.34,0,6.66-.06,10-.21a155.66,155.66,0,0,1-40-143.56H230.14a86.63,86.63,0,0,1-86.37-86.37v-514a86.63,86.63,0,0,1,86.37-86.37h514a86.61,86.61,0,0,1,86.37,86.37V714.06a156.93,156.93,0,0,1,35.19-4A155.1,155.1,0,0,1,974,754c.15-3.28.21-6.6.21-9.92v-514C974.25,103.56,870.69,0,744.11,0Z" }),
        createElement("polygon", { points: "735.67 735.65 735.67 238.59 591.9 238.59 591.9 415.24 382.39 415.24 382.39 238.59 238.62 238.59 238.62 735.65 382.39 735.65 382.39 559.01 591.9 559.01 591.9 735.65 735.67 735.65" })
      );
    }

    const workbenchCss = `
[class$="_brandIdentity"]:has(.hq-workbench-wordmark) {
  column-gap: 15px;
}
.hq-workbench-wordmark {
  display: inline-flex;
  align-items: baseline;
  column-gap: 9px;
  white-space: nowrap;
  font-family: "Microsoft YaHei UI", "PingFang SC", sans-serif;
}
.hq-workbench-wordmark > strong {
  color: var(--dsw-alias-label-primary);
  font-size: 17px;
  line-height: 22px;
  font-weight: 600;
  letter-spacing: 0.09em;
}
.hq-workbench-wordmark > small {
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 16px;
  font-weight: 400;
  letter-spacing: 0.04em;
}
:is([data-pane="sidebar"], [class*="sidebarCol"], [class$="_root"]:has(> [class*="_logoRow"])) {
  color: var(--dsw-alias-label-primary);
  background-color: var(--dsw-specific-sidebar-fill);
}
/* The desktop preload's shadow menu inherits its text and interaction tokens here. */
body:not([data-ds-dark-theme]) [data-windows-menu] {
  --dsw-alias-label-secondary: #344e42;
  --dsw-alias-interactive-bg-hover: #ccddd1;
}
body:not([data-ds-dark-theme]) :is([data-pane="sidebar"], [class*="sidebarCol"], [class$="_root"]:has(> [class*="_logoRow"])) {
  --dsw-alias-interactive-bg-hover: #d3e1d6;
  --dsw-alias-interactive-bg-active: #c6d9cc;
  --dsw-alias-button-elevated-fill: #d1e1d5;
  --dsw-alias-button-floating-hover: #c6d9cc;
}
body[data-ds-dark-theme] :is([data-pane="sidebar"], [class*="sidebarCol"], [class$="_root"]:has(> [class*="_logoRow"])) {
  --dsw-alias-label-primary: #f5eee1;
  --dsw-alias-label-secondary: #d2e2d5;
  --dsw-alias-label-tertiary: #becfc4;
  --dsw-alias-interactive-bg-hover: #255245;
  --dsw-alias-interactive-bg-active: #356151;
  --dsw-alias-button-elevated-fill: #245245;
  --dsw-alias-button-floating-hover: #356151;
}
[data-hardware-destinations] button[data-destination][aria-pressed="true"] {
  background: #194c3d !important;
  color: #faf3e6 !important;
  border-color: #678a73 !important;
}
body:not([data-ds-dark-theme]) [data-hardware-destinations] button[data-destination][aria-pressed="true"] {
  background: #d6e6da !important;
  color: #2e5140 !important;
  border-color: #99b7a4 !important;
}
body:not([data-ds-dark-theme]) .ew-head {
  background: var(--dsw-specific-sidebar-fill); color: var(--dsw-alias-label-primary);
}
body:not([data-ds-dark-theme]) .ew-head :is(select,button) {
  background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); border-color: #a5b9aa;
}
[data-hardware-destination] [data-hardware-header] { box-shadow: inset 0 -1px #af80594d; }
[data-hardware-destination="pcb"], [data-ecad-kind="pcb"] {
  box-shadow: inset 0 0 0 1px #527660;
}
:is([data-pane="sidebar"], [class*="sidebarCol"]) [aria-current="page"] {
  box-shadow: inset 3px 0 #d69365;
}
`;

    const pine = {
      light: "#396750",
      dark: "#93cfb0"
    };
    const pineHover = {
      light: "#2d5844",
      dark: "#b3e2c2"
    };
    const wash = {
      light: "#dceadf",
      dark: "#294c3e"
    };
    const HUAQIU_TOKENS = {
      "--dsw-alias-brand-primary": pine,
      "--dsw-alias-brand-primary-invert": {
        light: "#fafbf7",
        dark: "#102e25"
      },
      "--dsw-alias-brand-primary-new-colorprimary-new-color": pine,
      "--dsw-alias-brand-text": pine,
      "--dsw-alias-button-info-fill": pine,
      "--dsw-alias-button-info-hover": pineHover,
      "--dsw-alias-button-primary-dimmed": wash,
      "--dsw-alias-button-primary-fill": pine,
      "--dsw-alias-button-primary-hover": pineHover,
      "--dsw-alias-interactive-bg-hover-accent": wash,
      "--dsw-alias-link": pineHover,
      "--dsw-alias-state-business-primary": pine,
      "--dsw-alias-state-business-tertiary": wash,
      "--dsw-alias-bg-base": {
        light: "#f6f7f2",
        dark: "#18261f"
      },
      "--dsw-alias-bg-layer-1": {
        light: "#fcfcf8",
        dark: "#213229"
      },
      "--dsw-alias-bg-layer-2": {
        light: "#eef2eb",
        dark: "#2c3e34"
      },
      "--dsw-alias-bg-layer-3": {
        light: "#e3eae1",
        dark: "#364c40"
      },
      "--dsw-alias-label-primary": {
        light: "#293d32",
        dark: "#f4edde"
      },
      "--dsw-alias-label-secondary": {
        light: "#42594b",
        dark: "#c0cfc3"
      },
      "--dsw-alias-label-tertiary": {
        light: "#53695a",
        dark: "#a5b8a9"
      },
      "--dsw-specific-bubble": {
        light: "#e8efe7",
        dark: "#354539"
      },
      "--dsw-specific-bubble-highlight": wash,
      "--dsw-specific-sidebar-fill": {
        light: "#e1eae2",
        dark: "#122f28"
      },
      "--dsw-specific-sidebar-nav-item-active-accent": {
        light: "#c6d9cc",
        dark: "#345b4d"
      }
    };

    function apply(ctx) {
      ctx.slots.inject("sidebar.brand.mark", () =>
        ctx.slots.register({ name: "sidebar.brand.mark" }, huaqiuLogo)
      );
      ctx.slots.inject("sidebar.brand.name", () =>
        ctx.slots.register({ name: "sidebar.brand.name" }, () =>
          createElement("span", { className: "hq-workbench-wordmark" },
            createElement("strong", null, "华秋经纬"),
            createElement("small", null, "硬件工作台")
          )
        )
      );
      ctx.effect(
        () => ctx.theme.overrideTokens("@huaqiu/dsh-green-workbench", HUAQIU_TOKENS),
        "HuaQiu workbench colors"
      );
      ctx.effect(() => {
        const style = document.createElement("style");
        style.textContent = workbenchCss;
        document.head.append(style);
        return () => style.remove();
      }, "HuaQiu workbench surface colors");
    }

    return { inject: ["theme", "slots"], apply };
  }
});
