import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

export const name = "@huaqiu/dsh-xiaoqiu";
export const inject = ["webServer"];
const endpoint = "/api/v1/xiaoqiu/activity";

export function apply(ctx) {
  // A web-only or headless server should never open a window on its host machine.
  if (process.platform !== "win32" || !/[\\/]dsh-desktop-host[\\/]lib[\\/]index\.js$/i.test(process.argv[1] || "")) return;
  const dataRoot = process.env.HQ_EDGE_HOME;
  const directory = join(dataRoot && isAbsolute(dataRoot) ? dataRoot : join(homedir(), ".hq-edge"), "plugin-data", "dsh-xiaoqiu");
  const exe = fileURLToPath(new URL("./Xiaoqiu.exe", import.meta.url));
  ctx.effect(() => {
    let child, retry, stopping = false, latest = "idle light", failures = 0;
    function start() {
      const pet = spawn(exe, [directory], { windowsHide: true, stdio: ["pipe", "ignore", "inherit"] });
      child = pet;
      pet.stdin.on("error", () => {}); // Broken pipe while the native window is closing.
      pet.on("spawn", () => pet.stdin.write(latest + "\n"));
      pet.on("error", error => console.warn("[xiaoqiu] " + error.message));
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
