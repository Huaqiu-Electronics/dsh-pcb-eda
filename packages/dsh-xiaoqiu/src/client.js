window.__ModuleLoader__.load({
  id: "@huaqiu/dsh-xiaoqiu",
  factory(require) {
    const { createElement, useEffect, useState } = require("react");
    const endpoint = "/api/v1/xiaoqiu/activity";
    const NS = "settings.xiaoqiu";
    const SECTION_ID = "xiaoqiu";

    const zh = {
      nav: "小秋",
      title: "桌面伙伴 · 小秋",
      description: "小秋会在桌面上显示当前会话的状态。",
      statusLabel: "状态",
      statusUnavailable: "当前环境没有可用的桌面窗口",
      statusIdle: "空闲",
      statusWork: "正在工作",
      statusWait: "等待你确认",
      statusEnd: "本轮结束",
      themeLabel: "当前主题",
      light: "浅色",
      dark: "深色",
      wake: "唤醒小秋",
      wakeError: "唤醒失败，请重试",
      wakeHint: "小秋被隐藏时，可以在这里把它叫回来。",
      hideHint: "要让小秋打个盹或隐藏它，请在桌面小秋上右键。",
    };
    const en = {
      nav: "Xiaoqiu",
      title: "Desktop companion · Xiaoqiu",
      description: "Xiaoqiu shows the state of the current session on your desktop.",
      statusLabel: "Status",
      statusUnavailable: "No desktop window is available in this environment",
      statusIdle: "Idle",
      statusWork: "Working",
      statusWait: "Waiting for your confirmation",
      statusEnd: "Turn finished",
      themeLabel: "Current theme",
      light: "Light",
      dark: "Dark",
      wake: "Wake Xiaoqiu",
      wakeError: "Could not wake Xiaoqiu. Please try again.",
      wakeHint: "Bring Xiaoqiu back here whenever it is hidden.",
      hideHint: "Right-click the desktop pet to let it nap or hide it.",
    };

    const STATUS_KEY = {
      idle: "statusIdle",
      work: "statusWork",
      wait: "statusWait",
      end: "statusEnd",
    };

    const ROOT = {
      display: "flex", flexDirection: "column", gap: 16, boxSizing: "border-box",
      color: "var(--dsw-alias-label-primary)", fontSize: 13,
    };
    const HEADER = { display: "flex", alignItems: "center", gap: 14 };
    const PORTRAIT = { display: "block", flex: "none", imageRendering: "auto" };
    const HEADER_TEXT = { display: "flex", flexDirection: "column", gap: 4 };
    const TITLE = { fontSize: 16, fontWeight: 600 };
    const DESCRIPTION = { fontSize: 12, color: "var(--dsw-alias-label-secondary)" };
    const CARD = {
      display: "flex", flexDirection: "column", gap: 10, padding: "14px 16px",
      borderRadius: 12, boxSizing: "border-box",
      background: "color-mix(in srgb, var(--dsw-alias-label-primary) 3%, transparent)",
      border: "1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 10%, transparent)",
    };
    const ROW = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 };
    const ROW_LABEL = { color: "var(--dsw-alias-label-tertiary)" };
    const ROW_VALUE = { fontWeight: 500 };
    const STATUS = { ...ROW_VALUE, color: "var(--dsw-alias-state-success, #34c759)" };
    const WAKE = {
      display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8,
      alignSelf: "flex-start", padding: "6px 14px", borderRadius: 8,
      border: "1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 40%, transparent)",
      background: "color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent)",
      color: "inherit", font: "inherit", cursor: "pointer",
    };
    const WAKE_BUSY = { ...WAKE, cursor: "default", opacity: 0.6 };
    const WAKE_ICON = { display: "block", width: 24, height: 24 };
    const HINT = { fontSize: 11, color: "var(--dsw-alias-label-tertiary)" };
    const ERROR = { ...HINT, color: "var(--dsw-alias-state-error, #ff453a)" };
    const FOOTNOTE = { margin: 0, fontSize: 11, color: "var(--dsw-alias-label-tertiary)" };

    function statusText(t, snapshot) {
      if (!snapshot.available) return t("statusUnavailable");
      return t(STATUS_KEY[snapshot.activity] ?? "statusIdle");
    }

    /**
     * The settings page body. DSH supplies `t` (the registered locale namespace)
     * and our injected face; the section owns only its own action and messages.
     */
    function PetSection({ t: injectedT, pet }) {
      const t = injectedT ?? pet.translate;
      const [, refresh] = useState(0);
      const [error, setError] = useState(false);
      const [busy, setBusy] = useState(false);
      useEffect(() => pet.subscribe(() => refresh((value) => value + 1)), [pet]);

      const snapshot = pet.snapshot();
      const wake = async () => {
        setBusy(true);
        try {
          const response = await fetch(endpoint, {
            method: "POST", headers: { "X-Huaqiu-Xiaoqiu": "wake" },
          });
          setError(!response.ok);
        } catch {
          setError(true);
        } finally {
          setBusy(false);
        }
      };

      return createElement("div", { style: ROOT },
        createElement("div", { style: HEADER },
          createElement("img", {
            src: "__XIAOQIU_PORTRAIT__", width: 52, height: 52, alt: "",
            draggable: false, style: PORTRAIT,
          }),
          createElement("div", { style: HEADER_TEXT },
            createElement("div", { style: TITLE }, t("title")),
            createElement("div", { style: DESCRIPTION }, t("description")),
          ),
        ),
        createElement("div", { style: CARD },
          createElement("div", { style: ROW },
            createElement("span", { style: ROW_LABEL }, t("statusLabel")),
            createElement("span", {
              role: "status", style: snapshot.available ? STATUS : ROW_VALUE,
            }, statusText(t, snapshot)),
          ),
          createElement("div", { style: ROW },
            createElement("span", { style: ROW_LABEL }, t("themeLabel")),
            createElement("span", { style: ROW_VALUE }, snapshot.theme === "dark" ? t("dark") : t("light")),
          ),
          createElement("button", {
            type: "button", style: busy ? WAKE_BUSY : WAKE, onClick: wake, disabled: busy,
            "aria-label": t("wake"),
          },
            createElement("img", {
              src: "__XIAOQIU_PORTRAIT__", width: 24, height: 24, alt: "",
              draggable: false, style: WAKE_ICON,
            }),
            createElement("span", null, t("wake")),
          ),
          createElement("div", { style: HINT }, t("wakeHint")),
          !snapshot.available && createElement("div", { style: HINT }, t("statusUnavailable")),
          error && createElement("div", { role: "status", style: ERROR }, t("wakeError")),
        ),
        createElement("p", { style: FOOTNOTE }, t("hideHint")),
      );
    }

    return {
      inject: ["slots", "locale"],
      apply(ctx) {
        if (ctx.locale) {
          const register = () => ctx.locale.register(NS, { zh, en });
          if (typeof ctx.effect === "function") ctx.effect(register, "xiaoqiu: dictionaries");
          else register();
        }
        const bound = ctx.locale?.bind(NS);
        const t = (key) => (typeof bound === "function" ? bound(key) : (zh[key] ?? key));
        const slots = ctx.slots;
        if (!slots) return;

        // The session feed lives in its own scope; the root-scoped settings
        // section reads a plain snapshot holder, never a session-bound handle.
        const listeners = new Set();
        let snapshot = { activity: "idle", theme: "light", available: false };
        const notify = () => { for (const listener of listeners) listener(); };
        const face = {
          snapshot: () => snapshot,
          subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        };

        // One row in Settings, next to About and the other product sections.
        // The sidebar footer gets no icon: the row is the pet's only entry point.
        const registerSection = () => slots.inject("settings.section", () => slots.register({
          name: "settings.section",
          id: SECTION_ID,
          // DSH renders settings rows by ascending `order` (see
          // ui-settings-general's `rows` projection). 89 sits directly above
          // @huaqiu/dsh-huaqiu-about (90), which owns the final row; 95 put the
          // pet after About.
          order: 89,
          label: () => t("nav"),
          locale: NS,
          inject: () => ({ translate: t, pet: face }),
        }, PetSection));
        if (typeof ctx.effect === "function") {
          ctx.effect(registerSection, "xiaoqiu: settings section");
        } else {
          registerSection();
        }

        ctx.inject?.(["uiSession"], (scope) => {
          const current = scope.uiSession.adapter.current, status = scope.uiSession.sessionStatus;
          const abort = new AbortController();
          let id, state, pending, sending = false, retry, last;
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
                if (!snapshot.available) {
                  snapshot = { ...snapshot, available: true };
                  notify();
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
            const theme = typeof document !== "undefined" && document.body.hasAttribute("data-ds-dark-theme") ? "dark" : "light";
            const value = (ended ? "end" : next) + " " + theme;
            id = nextId; state = next;
            const shown = { ...snapshot, activity: ended ? "end" : next, theme };
            if (shown.activity !== snapshot.activity || shown.theme !== snapshot.theme) {
              snapshot = shown;
              notify();
            }
            if (last === next + " " + theme && !ended) return;
            last = next + " " + theme;
            pending = value; void flush();
          }
          const offCurrent = current.subscribe(update), offStatus = status.subscribe(update);
          const theme = typeof MutationObserver !== "undefined" ? new MutationObserver(update) : undefined;
          theme?.observe(document.body, { attributes: true, attributeFilter: ["data-ds-dark-theme"] });
          update();
          return () => { abort.abort(); clearTimeout(retry); theme?.disconnect(); offCurrent(); offStatus(); };
        });
      },
    };
  }
});
