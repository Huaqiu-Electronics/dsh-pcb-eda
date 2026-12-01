window.__ModuleLoader__.load({
  id: "@huaqiu/dsh-xiaoqiu",
  factory(require) {
    const { createElement, Fragment, useState } = require("react");
    const endpoint = "/api/v1/xiaoqiu/activity";
    const wakeLabel = "唤醒小秋";
    function WakeButton() {
      const [error, setError] = useState(false);
      async function wake() {
        try {
          const response = await fetch(endpoint, { method: "POST", headers: { "X-Huaqiu-Xiaoqiu": "wake" } });
          setError(!response.ok);
        } catch { setError(true); }
      }
      return createElement(Fragment, null,
        createElement("style", null, `
          .hq-xiaoqiu-wake { display:grid; place-items:center; flex:none; width:34px; height:36px; padding:0;
            border:0; border-radius:6px; background:transparent; cursor:pointer; color:inherit }
          .hq-xiaoqiu-wake:hover { background:var(--dsw-alias-interactive-bg-hover) }
          .hq-xiaoqiu-wake:focus-visible { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:-2px }
        `),
        createElement("button", { className: "hq-xiaoqiu-wake", type: "button", title: wakeLabel,
          "aria-label": wakeLabel, onClick: wake },
          createElement("img", { src: "__XIAOQIU_PORTRAIT__", width: 28, height: 28, alt: "", draggable: false })),
        error && createElement("span", { role: "status" }, "唤醒失败，请重试")
      );
    }
    return { inject: ["slots"], apply(ctx) {
      ctx.inject(["uiSession"], scope => scope.effect(() => {
        const current = scope.uiSession.adapter.current, status = scope.uiSession.sessionStatus;
        const abort = new AbortController();
        let id, state, pending, sending = false, retry, last, removeButton;
        async function flush() {
          if (sending || abort.signal.aborted || !pending) return;
          clearTimeout(retry); sending = true;
          try {
            while (pending && !abort.signal.aborted) {
              const value = pending;
              const res = await fetch(endpoint, {
                method: "POST", headers: { "X-Huaqiu-Xiaoqiu": value }, signal: abort.signal
              });
              if (res.status === 404) { pending = undefined; break; }
              if (!res.ok) throw new Error(String(res.status));
              if (!removeButton && !abort.signal.aborted) {
                removeButton = scope.slots.inject("sidebar.footer.action", () => scope.slots.register({
                  name: "sidebar.footer.action", id: "huaqiu-xiaoqiu-wake"
                }, WakeButton));
              }
              if (pending === value) pending = undefined;
            }
          } catch {
            if (!abort.signal.aborted) retry = setTimeout(flush, 1500);
          } finally { sending = false; }
        }
        function update() {
          const nextId = current.getSnapshot().key;
          const snap = status.getSnapshot().get(nextId);
          const next = snap?.pendingInteraction ? "wait" : snap?.running ? "work" : "idle";
          const ended = id === nextId && (state === "work" || state === "wait") && next === "idle" && snap?.running === false;
          const theme = document.body.hasAttribute("data-ds-dark-theme") ? "dark" : "light";
          const value = (ended ? "end" : next) + " " + theme;
          id = nextId; state = next;
          if (last === next + " " + theme && !ended) return;
          last = next + " " + theme;
          pending = value; void flush();
        }
        const offCurrent = current.subscribe(update), offStatus = status.subscribe(update);
        const theme = new MutationObserver(update);
        theme.observe(document.body, { attributes: true, attributeFilter: ["data-ds-dark-theme"] });
        update();
        return () => { abort.abort(); clearTimeout(retry); theme.disconnect(); offCurrent(); offStatus(); removeButton?.(); };
      }, "Xiaoqiu current session"));
    } };
  }
});
