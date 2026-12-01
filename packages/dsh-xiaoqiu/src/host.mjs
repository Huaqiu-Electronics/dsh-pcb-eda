import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const name = "@huaqiu/dsh-xiaoqiu";
export const inject = ["webServer"];
const endpoint = "/api/v1/xiaoqiu/activity";

/** Path segment that marks a location inside an Electron asar archive. */
const PACKED = `${sep}app.asar${sep}`;

/**
 * The on-disk twin of a path that points inside an Electron asar archive.
 *
 * A packed Desktop install keeps this package's JavaScript inside `app.asar` and
 * unpacks the window binary next to it, because `CreateProcess` cannot start a
 * program that only exists in an archive: `spawn` refuses an archived `.exe`
 * synchronously with `EFTYPE`, and Electron's patched `fs` still reports that
 * path as existing, so nothing else reveals the mistake. Resolution therefore
 * has to leave the archive on its own.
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
 * The window binary this package ships, as a path a child process can execute.
 * @param moduleUrl - `import.meta.url` of this module.
 * @returns absolute path of `lib/Xiaoqiu.exe`, outside the archive when packed.
 */
export function executablePath(moduleUrl) {
  return unpackedPath(fileURLToPath(new URL("./Xiaoqiu.exe", moduleUrl)));
}

export function apply(ctx) {
  // A web-only or headless server should never open a window on its host machine.
  if (process.platform !== "win32" || !/[\\/]dsh-desktop-host[\\/]lib[\\/]index\.js$/i.test(process.argv[1] || "")) return;
  const dataRoot = process.env.HQ_EDGE_HOME;
  const directory = join(dataRoot && isAbsolute(dataRoot) ? dataRoot : join(homedir(), ".hq-edge"), "plugin-data", "dsh-xiaoqiu");
  const exe = executablePath(import.meta.url);
  ctx.effect(() => {
    let child, retry, stopping = false, latest = "idle light", failures = 0;
    function start() {
      let pet;
      try {
        pet = spawn(exe, [directory], { windowsHide: true, stdio: ["pipe", "ignore", "inherit"] });
      } catch (error) {
        // A packaging fault: the binary is not where a process can reach it, and
        // every retry would fail the same way. Reported once, the window stays
        // closed and the wake endpoint keeps answering so the client can say so.
        console.warn("[xiaoqiu] 无法启动桌面窗口: " + error.message + " (" + exe + ")");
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
            clearTimeout(retry); failures = 0; start();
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
    start();
    return () => {
      stopping = true; clearTimeout(retry); unregister();
      child?.stdin.end(); // EOF also closes the window if the desktop Host exits abruptly.
    };
  }, "Xiaoqiu desktop window");
}
