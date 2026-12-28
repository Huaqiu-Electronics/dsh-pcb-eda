"""Exercise the release tgz in a temporary DSH profile on a Windows desktop."""
import ctypes
from ctypes import wintypes as wt
import json
import os
from pathlib import Path
import queue
import subprocess
import tarfile
import tempfile
import threading
import time
import urllib.error
import urllib.request
import psutil
from PIL import ImageGrab
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
product = Path(os.environ["LOCALAPPDATA"]) / "Programs/Huaqiu Electronic Design Agent Platform"
u = ctypes.windll.user32
u.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
u.WindowFromPoint.argtypes = [wt.POINT]
u.WindowFromPoint.restype = wt.HWND
u.GetAncestor.restype = wt.HWND
u.GetAncestor.argtypes = [wt.HWND, wt.UINT]
callback_type = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)


def until(fn, timeout=12):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        result = fn()
        if result:
            return result
        time.sleep(.08)
    raise AssertionError("Timed out: " + str(fn))


def cat_window(parent):
    matches = []
    children = {p.pid for p in psutil.Process(parent).children(recursive=True) if p.name().lower() == "xiaoqiu.exe"}
    def visit(hwnd, _):
        pid = wt.DWORD()
        u.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value in children and u.IsWindowVisible(hwnd):
            title = ctypes.create_unicode_buffer(100)
            u.GetWindowTextW(hwnd, title, 100)
            if title.value == "小秋 · 华秋 DSH 桌面伙伴":
                matches.append(hwnd)
        return True
    u.EnumWindows(callback_type(visit), 0)
    return matches[0] if matches else None


def cat_process(parent):
    """The window process the Host started, whether or not it shows a window."""
    return next((p for p in psutil.Process(parent).children(recursive=True)
                 if p.name().lower() == "xiaoqiu.exe"), None)


def box(hwnd):
    r = wt.RECT()
    assert u.GetWindowRect(hwnd, ctypes.byref(r))
    return (r.left, r.top, r.right, r.bottom)


def desktop_drag(hwnd):
    l, t, r, b = box(hwnd)
    x, y = (l + r) // 2, t + (b - t) * 2 // 3
    assert u.GetAncestor(u.WindowFromPoint(wt.POINT(x, y)), 2) == hwnd, "Sprite is not hit-testable"
    assert u.GetAncestor(u.WindowFromPoint(wt.POINT(l + 1, t + 1)), 2) != hwnd, "Transparent margin blocks the desktop"
    screens = []
    moncb = ctypes.WINFUNCTYPE(wt.BOOL, wt.HANDLE, wt.HDC, ctypes.POINTER(wt.RECT), wt.LPARAM)
    def monitor(_, __, data, ___):
        m = data.contents
        screens.append((m.left, m.top, m.right, m.bottom))
        return True
    u.EnumDisplayMonitors(None, None, moncb(monitor), 0)
    screen = next((s for s in screens if not (s[0] <= x < s[2] and s[1] <= y < s[3])), screens[0])
    dx, dy = screen[0] + (screen[2] - screen[0]) // 3 - x, screen[1] + (screen[3] - screen[1]) // 3 - y
    previous = wt.POINT()
    u.GetCursorPos(ctypes.byref(previous))
    try:
        u.SetCursorPos(x, y); time.sleep(.15)
        u.mouse_event(2, 0, 0, 0, 0)
        try:
            time.sleep(.1)
            for i in range(1, 13):
                u.SetCursorPos(x + dx * i // 12, y + dy * i // 12)
                time.sleep(.045)
        finally:
            u.mouse_event(4, 0, 0, 0, 0)
        until(lambda: abs(box(hwnd)[0] - l - dx) <= 3 and abs(box(hwnd)[1] - t - dy) <= 3)
        print("Desktop drag:", (l,t), "->", box(hwnd)[:2], "available monitors:", screens, flush=True)
        return box(hwnd)[:2]
    finally:
        u.SetCursorPos(previous.x, previous.y)


def has_surface(hwnd, color):
    # Capture only the small native window and keep the image in memory.
    pixels = ImageGrab.grab(bbox=box(hwnd), all_screens=True).convert("RGB")
    return sum(n for n, c in (pixels.getcolors(pixels.width*pixels.height) or []) if c == color) > 35


def wake(endpoint):
    """Ask the Host to wake the pet; it answers 503 until the window process is up."""
    request = urllib.request.Request(endpoint, data=b"", method="POST", headers={"X-Huaqiu-Xiaoqiu":"wake"})
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            return response.status
    except urllib.error.HTTPError as error:
        return error.code


def open_pet_settings(page):
    """Reach the pet row in Settings (the shell moves the Settings door between releases)."""
    if page.get_by_role("dialog").count() == 0:
        trigger = page.get_by_role("button", name="设置", exact=True)
        if trigger.count():
            trigger.last.click()
        else:
            page.get_by_role("button", name="账号菜单", exact=True).click()
            item = page.get_by_role("menuitem", name="设置", exact=True)
            if item.count() == 0:
                item = page.get_by_role("button", name="设置", exact=True).last
            item.click()
    row = page.get_by_role("button", name="小秋", exact=True)
    row.wait_for(timeout=8000)
    if row.get_attribute("aria-current") != "true":
        row.click()


def hide_from_menu(hwnd):
    left, top, right, bottom = box(hwnd)
    point = wt.POINT((left + right) // 2, top + (bottom - top) * 2 // 3)
    assert u.GetAncestor(u.WindowFromPoint(point), 2) == hwnd
    owner = wt.DWORD()
    u.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
    previous = wt.POINT()
    u.GetCursorPos(ctypes.byref(previous))
    try:
        u.SetCursorPos(point.x, point.y)
        u.mouse_event(8, 0, 0, 0, 0)
        u.mouse_event(16, 0, 0, 0, 0)
        # Invoke the named menu item in this test process only, independent of DPI or menu placement.
        script = """
          Add-Type -AssemblyName UIAutomationClient
          $root = [System.Windows.Automation.AutomationElement]::RootElement
          $byPid = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$env:XIAOQIU_TEST_PID)
          $byName = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, '隐藏小秋')
          foreach ($window in $root.FindAll([System.Windows.Automation.TreeScope]::Children, $byPid)) {
            $item = $window.FindFirst([System.Windows.Automation.TreeScope]::Subtree, $byName)
            if ($item) { $item.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); exit 0 }
          }
          exit 1
        """
        subprocess.run(["powershell.exe","-NoProfile","-Command",script], timeout=15, check=True,
                       creationflags=subprocess.CREATE_NO_WINDOW, env=dict(os.environ, XIAOQIU_TEST_PID=str(owner.value)))
        until(lambda:not u.IsWindowVisible(hwnd))
    finally:
        u.SetCursorPos(previous.x, previous.y)


with tempfile.TemporaryDirectory(prefix="xiaoqiu-qa-") as tmp:
    home = Path(tmp)
    profile = home / "profiles/desktop"
    bundles = ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@huaqiu/hardware-engineering"]
    for pkg in ["dsh-huaqiu-workbench-themes", "dsh-xiaoqiu"]:
        version = json.loads((root / pkg / "package.json").read_text(encoding="utf-8"))["version"]
        name = "@huaqiu/" + pkg
        with tarfile.open(root / ("huaqiu-" + pkg + "-" + version + ".tgz")) as arc:
            for item in arc:
                if item.isfile():
                    dst = profile / "node_modules" / name / Path(item.name).relative_to("package")
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    dst.write_bytes(arc.extractfile(item).read())
    (profile / "package.json").write_text(json.dumps({"name":"dsh-profile-web", "private":True, "dsh":{"profile":{"bundles":bundles}}}))
    env = dict(os.environ, DSH_HOME=tmp, HQ_EDGE_HOME=str(home / "data"), DSH_AGENTS_HOME=str(home / "agents"),
               ELECTRON_RUN_AS_NODE="1", DSH_TELEMETRY_DISABLED="1")
    path = home / "data/plugin-data/dsh-xiaoqiu/position.txt"
    hidden = home / "data/plugin-data/dsh-xiaoqiu/hidden.txt"
    for attempt in range(2):
        proc = subprocess.Popen(["node",str(root/"dsh-pcb-eda/.smoke/bom_desktop_host.cjs"),str(product/(product.name+".exe")),
                                 str(product/"resources/app.asar/dsh"),str(profile)], cwd=tmp, env=env,
                                stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, creationflags=subprocess.CREATE_NO_WINDOW)
        hwnd = None
        try:
            ready = queue.Queue()
            threading.Thread(target=lambda:ready.put(proc.stdout.readline().strip()), daemon=True).start()
            url = ready.get(timeout=40)
            assert url.startswith("http://127.0.0.1:")
            if attempt == 1:
                # The previous run ended hidden. A restarted shell must start the
                # window process and still leave it closed, then honour a wake at
                # the position the drag saved before the restart.
                until(lambda:cat_process(proc.pid))
                time.sleep(3)
                assert hidden.exists() and cat_window(proc.pid) is None, "a hidden pet reappeared after restarting"
                endpoint = url.split("/?")[0].rstrip("/") + "/api/v1/xiaoqiu/activity"
                until(lambda:wake(endpoint) == 204)
                hwnd = until(lambda:cat_window(proc.pid))
                until(lambda:box(hwnd)[:2] == saved)
                until(lambda:not hidden.exists())
                print("PASS a hidden pet stays hidden across a restart and wakes at the saved position.", flush=True)
                continue
            hwnd = until(lambda:cat_window(proc.pid))
            with sync_playwright() as p:
                browser = p.chromium.launch(channel="chrome",headless=True,timeout=15000)
                page = browser.new_page(locale="zh-CN", color_scheme="light")
                with page.expect_response(lambda res: res.url.endswith("/xiaoqiu/activity") and res.status == 204):
                    page.goto(url)
                for label in ["继续","稍后配置","暂时跳过"]:
                    try: page.get_by_role("button", name=label, exact=True).last.click(timeout=700)
                    except Exception: pass
                open_pet_settings(page)
                trigger = page.get_by_role("button", name="唤醒小秋", exact=True)
                trigger.wait_for()
                assert trigger.count() == 1 and trigger.locator("img").evaluate("(img)=>img.complete && img.naturalWidth > 0")
                for theme, bg in [("light",(251,250,247)),("dark",(40,50,69)),("light",(251,250,247))]:
                    page.emulate_media(color_scheme=theme)
                    until(lambda:page.evaluate("() => document.body.hasAttribute('data-ds-dark-theme')") == (theme == "dark"))
                    response = page.request.post(url.split("/?")[0].rstrip("/") + "/api/v1/xiaoqiu/activity", headers={"X-Huaqiu-Xiaoqiu":"wait " + theme})
                    assert response.status == 204
                    until(lambda: has_surface(hwnd,bg))
                assert page.locator("hq-floating-pet").count() == 0
                saved = desktop_drag(hwnd)
                until(lambda:path.exists() and path.read_text() == "%d,%d" % saved)
                for _ in range(2):
                    hide_from_menu(hwnd)
                    for mode in ["work", "wait"]:
                        res = page.request.post(url.split("/?")[0].rstrip("/") + "/api/v1/xiaoqiu/activity",
                                                headers={"X-Huaqiu-Xiaoqiu": mode + " light"})
                        assert res.status == 204
                    time.sleep(.2)
                    assert u.IsWindow(hwnd) and not u.IsWindowVisible(hwnd)
                    open_pet_settings(page)
                    with page.expect_response(lambda r:r.request.headers.get("x-huaqiu-xiaoqiu") == "wake" and r.status == 204):
                        trigger.click(timeout=4000)
                    until(lambda:u.IsWindowVisible(hwnd) and box(hwnd)[:2] == saved)
                    assert cat_window(proc.pid) == hwnd
                # End this run hidden: the second pass restarts the shell and must
                # not bring the pet back on its own.
                hide_from_menu(hwnd)
                until(lambda:hidden.exists())
                print("PASS repeated native hide, hidden session updates and settings wake at the saved position.", flush=True)
                browser.close()
        finally:
            proc.stdin.close(); proc.wait(timeout=25)
            if hwnd: until(lambda:not u.IsWindow(hwnd))
print("PASS packaged DSH startup, native themed activity, transparent hit test, desktop drag, restore and teardown.")
