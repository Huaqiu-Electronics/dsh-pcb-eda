import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const name = "@huaqiu/dsh-xiaoqiu";
export const inject = ["webServer"];

/**
 * Service key the Desktop Host publishes for packaged native helpers.
 *
 * Kept in step with `NATIVE_TOOLS_SERVICE` in `@huaqiu/dsh-plugin-utils`: this
 * module is plain ESM with no dependencies, so it reads the contract by name and
 * the shared package owns the type. `test/packaging.test.ts` fails if they drift.
 */
export const NATIVE_TOOLS_SERVICE = "desktopNativeTools";

const endpoint = "/api/v1/xiaoqiu/activity";

/** Path segment that marks a location inside an Electron asar archive. */
const PACKED = `${sep}app.asar${sep}`;

/**
 * The on-disk twin of a path that points inside an Electron asar archive.
 *
 * Only the development fallback needs this now: a packaged Desktop install gets
 * the window binary from the Host's native-tool service, which already answers
 * with a path outside the archive. A source Electron build still runs this
 * package's own `lib/Xiaoqiu.exe`, and `CreateProcess` cannot start a program that
 * only exists in `app.asar` — `spawn` refuses it synchronously with `EFTYPE`,
 * while Electron's patched `fs` still reports the archived path as existing, so
 * nothing else reveals the mistake.
 * @param path - absolute path that may be inside an asar archive.
 * @returns the `app.asar.unpacked` twin when it exists, else the input.
 */
export function unpackedPath(path) {
  const normalized = path.replaceAll("/", sep);
  const index = normalized.indexOf(PACKED);
  if (index < 0) return path;
  const twin = normalized.slice(0, index) + sep + "app.asar.unpacked" + sep + normalized.slice(index + PACKED.length);
  return existsSync(twin) ? twin : path;
}

/**
 * The window binary this package builds, as a path a child process can execute.
 * @param moduleUrl - `import.meta.url` of this module.
 * @returns absolute path of `lib/Xiaoqiu.exe`, outside the archive when packed.
 */
export function executablePath(moduleUrl) {
  return unpackedPath(fileURLToPath(new URL("./Xiaoqiu.exe", moduleUrl)));
}

/**
 * The native-tool registry the Desktop Host published, when there is one.
 * @param context - Cordis context.
 * @returns the registry, or undefined on a Host without the capability.
 */
function registryOf(context) {
  const registry = typeof context?.get === "function" ? context.get(NATIVE_TOOLS_SERVICE) : undefined;
  return registry !== undefined && typeof registry.resolve === "function" ? registry : undefined;
}

/**
 * Find the window binary to launch.
 *
 * The Desktop application owns this executable and tells us where it put it; this
 * package never derives an installation path, because a guessed path is how the
 * window silently stops opening. Only `DSH_DESKTOP_DEV_APP=1` — set by a source
 * checkout's development launcher, never by an installed build — may fall back to
 * the copy beside this module.
 * @param options - resolution inputs.
 * @param options.context - Cordis context carrying `desktopNativeTools`.
 * @param options.development - whether this process is a development application.
 * @param options.moduleUrl - `import.meta.url` of this module.
 * @returns the executable path, or a diagnostic naming what is missing.
 */
export async function resolveWindow({ context, development = false, moduleUrl }) {
  const registry = registryOf(context);
  if (registry !== undefined) {
    try {
      const descriptor = await registry.resolve("xiaoqiu");
      const path = descriptor?.executablePath;
      if (typeof path === "string" && path !== "") return { executablePath: path };
    } catch (error) {
      return {
        diagnostic: "桌面原生工具解析失败（" + (error?.message ?? String(error))
          + "），请重新安装或重新打包桌面应用。",
      };
    }
  }
  if (development) return { executablePath: executablePath(moduleUrl) };
  return {
    diagnostic: registry === undefined
      ? "当前 Host 没有桌面原生工具能力（" + NATIVE_TOOLS_SERVICE + "）——华秋 DSH 桌面应用会提供它，"
        + "dsh web 与服务器部署不会，也没有窗口可开。"
      : "桌面安装包内没有 Xiaoqiu.exe（resources/native-tools/win32-x64/），请重新安装桌面应用；"
        + "开发环境可用 DSH_DESKTOP_DEV_APP=1 使用本包自行构建的窗口程序。",
  };
}

export function apply(ctx) {
  // A web-only or headless server should never open a window on its host machine.
  if (process.platform !== "win32" || !/[\\/]dsh-desktop-host[\\/]lib[\\/]index\.js$/i.test(process.argv[1] || "")) return;
  // Explicit, development-only: an installed application must use the binary the
  // Desktop package staged, never an older one that happened to ship in this npm
  // package.
  const development = process.env.DSH_DESKTOP_DEV_APP === "1";
  const dataRoot = process.env.HQ_EDGE_HOME;
  const directory = join(dataRoot && isAbsolute(dataRoot) ? dataRoot : join(homedir(), ".hq-edge"), "plugin-data", "dsh-xiaoqiu");
  ctx.effect(() => {
    let child, retry, stopping = false, latest = "idle light", failures = 0, located, reported = false;
    function window() {
      located ??= resolveWindow({ context: ctx, development, moduleUrl: import.meta.url });
      return located;
    }
    async function start() {
      const target = await window();
      if (target.executablePath === undefined) {
        // A deployment or packaging fault: every retry would fail the same way, and
        // the wake endpoint keeps answering so the client can show its own hint.
        if (!reported) {
          reported = true;
          console.warn("[xiaoqiu] 无法启动桌面窗口: " + target.diagnostic);
        }
        return;
      }
      const exe = target.executablePath;
      let pet;
      try {
        pet = spawn(exe, [directory], { windowsHide: true, stdio: ["pipe", "ignore", "inherit"] });
      } catch (error) {
        if (!reported) {
          reported = true;
          console.warn("[xiaoqiu] 无法启动桌面窗口: " + error.message + " (" + exe + ")");
        }
        return;
      }
      child = pet;
      pet.stdin.on("error", () => {}); // Broken pipe while the native window is closing.
      pet.on("spawn", () => pet.stdin.write(latest + "\n"));
      pet.on("error", error => console.warn("[xiaoqiu] " + error.message + " (" + exe + ")"));
      const started = Date.now();
      pet.on("close", () => {
        if (child !== pet) return;
        child = undefined;
        if (stopping) return;
        if (Date.now() - started > 30000) failures = 0;
        if (++failures <= 3) retry = setTimeout(start, failures * 1000);
        else console.warn("[xiaoqiu] 桌面窗口连续启动失败，请检查系统日志并重新启用插件。");
      });
    }
    const unregister = ctx.webServer.register({
      kind: "exact", path: endpoint,
      handler(req, res) {
        const value = req.headers["x-huaqiu-xiaoqiu"];
        if (req.method === "POST" && value === "wake") {
          if (!child?.stdin.writable || child.exitCode !== null) {
            clearTimeout(retry); failures = 0; void start();
          }
          // Nothing to wake when the binary could not start at all: the client
          // shows its retry hint instead of pretending the window opened.
          if (!child?.stdin.writable) { res.writeHead(503); res.end(); return; }
          child.stdin.write("wake\n");
          res.writeHead(204, { "Cache-Control": "no-store" }); res.end(); return;
        }
        if (req.method !== "POST" || typeof value !== "string" || !/^(idle|work|wait|end) (light|dark)$/.test(value)) {
          res.writeHead(400); res.end(); return;
        }
        latest = value;
        if (child?.stdin.writable) child.stdin.write(value + "\n");
        res.writeHead(204, { "Cache-Control": "no-store" }); res.end();
      }
    });
    void start();
    return () => {
      stopping = true; clearTimeout(retry); unregister();
      child?.stdin.end(); // EOF also closes the window if the desktop Host exits abruptly.
    };
  }, "Xiaoqiu desktop window");
}
