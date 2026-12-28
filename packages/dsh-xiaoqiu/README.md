# 华秋 DSH 桌面伙伴「小秋」

小秋是华秋 DSH 的 Windows 桌面伙伴。启用插件后，它会跟随 DSH 桌面端启动，首次出现在主屏右下角。即使工作台已最小化，你也能从小秋的动作看出当前会话是否在等你确认。退出 DSH 时，小秋也会关闭。

它的入口在 DSH 设置页的「小秋」行（与「关于」等行并列）：那里显示当前状态与主题，也可以唤醒被隐藏的小秋。工作台左下角不再注入按钮图标。

## 安装与卸载

在 DSH 工作台的插件管理页选择离线包 `huaqiu-dsh-xiaoqiu-*.tgz`，在桌面配置中启用 `@huaqiu/dsh-xiaoqiu`，然后重启 DSH。小秋可以与华秋外观插件、工程工作台插件搭配使用。若曾安装同名旧版 0.4.0，请先恢复此前使用的外观插件版本。

也可以在离线包所在目录打开 PowerShell，通过 DSH CLI 安装到桌面配置：

```powershell
$cli = Join-Path $env:LOCALAPPDATA 'Programs\Huaqiu Electronic Design Agent Platform\resources\runtime\cli\bin\dsh.cmd'
& $cli plugin --profile desktop add --offline --ignore-scripts (Resolve-Path '.\huaqiu-dsh-xiaoqiu-*.tgz').Path
```

卸载时，在同一 PowerShell 窗口执行以下命令，然后重启 DSH：

```powershell
& $cli plugin --profile desktop remove '@huaqiu/dsh-xiaoqiu'
```

## 桌面互动

| 操作 | 小秋的反应 |
| --- | --- |
| 单击 / 双击 | 单击摸头，双击跳跃。 |
| 按住并拖动 | 可拖到另一台显示器。松开后保存位置，下次启动时恢复。 |
| 右键 →「回到主屏」 | 回到主屏工作区右下角，并保存新位置。 |
| 空闲时右键 →「让小秋打个盹」 | 小秋开始打盹，再次右键可选「叫醒小秋」。 |
| 右键 →「隐藏小秋」 | 本次运行中保持隐藏，任务状态变化时也不会弹出。选择会记在插件数据目录里，重启 DSH 后小秋仍然是隐藏的。 |
| 在设置页「小秋」行点击「唤醒小秋」 | 小秋在原处挥爪，显示「我在这儿！」。 |

小秋窗口获得焦点后，也可用键盘操作：方向键每次移动 12 像素，`Home` 回到主屏，空格或回车摸头。

小秋会跟随**当前会话**切换动作：任务运行时捧起电路板，等待交互时举爪并显示「这一步等你确认」，本轮结束时短暂显示「这一轮结束啦」。空闲时，它会看向附近的指针、眨眼和摆尾。指针移开且空闲一分钟后，它会自行打盹。提示气泡和右键菜单跟随 DSH 的深浅主题，关闭 Windows 动画效果后，各状态以静态姿势显示。

位置默认保存在 `~/.hq-edge/plugin-data/dsh-xiaoqiu/position.txt`，隐藏的选择记在同一目录的 `hidden.txt` 里（该文件存在即表示隐藏，点击「唤醒小秋」会删掉它）。若将 `HQ_EDGE_HOME` 设为绝对路径，这两个文件就保存在该目录下的 `plugin-data/dsh-xiaoqiu/` 中。

## 窗口程序从哪来

打包好的 Windows 桌面端把 `Xiaoqiu.exe` 放在安装目录的 `resources/native-tools/win32-x64/` 下（与 `app.asar` 同级），由桌面 Host 通过 `desktopNativeTools` 服务解析，插件只负责启动它。因此本 npm 包**不再决定**安装后的窗口程序是哪一份：安装包里的版本随桌面端构建，插件不会去猜 Electron 的安装路径，也不会自己下载或解压。

需要区分三种情况：

- **桌面端**：Host 解析到就启动；解析不到（安装包没带、或 Host 没有该能力）会打印一条中文诊断并保持窗口关闭，插件的「唤醒小秋」接口照常返回 `503`，设置页的「小秋」行据此提示重试。
- **dsh web / 服务器部署**：没有这个能力，也不会开窗，这是正常状态，不报警。
- **开发（源码运行桌面端）**：`DSH_DESKTOP_DEV_APP=1` 时才会退回到本包 `lib/Xiaoqiu.exe`。这个回退是显式的、只给开发用：已发布的桌面端不会因为它而启动一个旧二进制（`app.asar` 内的路径会自动换成 `app.asar.unpacked` 中的副本）。

`lib/Xiaoqiu.exe` 仍然随包构建和发布，那是开发回退的产物，也是源码构建方式的验证；安装后的运行时用的是桌面端那一份。

## 从源码构建

本仓库的 `packages/dsh-xiaoqiu` 是该插件唯一的源码与发布位置，独立仓库已并入。一个包里有三样东西，各有各的工具链：

| 产物 | 来源 | 构建方式 |
| --- | --- | --- |
| `lib/host.mjs` | `src/host.mjs` | 原样复制 |
| `lib/client.js` | `src/client.js` | 把每一处 `__XIAOQIU_PORTRAIT__` 换成设置页头像的 data URL |
| `lib/Xiaoqiu.exe` | `src/DesktopPet.cs` | 用 Windows 自带的 .NET Framework 4 C# 编译器编译 |

在 Windows 上（Node.js + .NET Framework 4 即可，不需要 SDK、NuGet 或 MSBuild）：

```powershell
pnpm build
pnpm pack --pack-destination ..
```

`pnpm build` 会把包版本写进程序集版本，因此发布的 exe 不会自称一个包并不具备的版本；编译成功后同时刷新 `prebuilt/Xiaoqiu.exe`。在非 Windows 机器上构建时，两个脚本照常产出，exe 取用 `prebuilt/` 里最近一次 Windows 构建的二进制并给出提示——代码只有这一份，但桌面窗口本身只能在 Windows 上编译。制作离线包时 `pnpm pack` 会先自动构建。

### 修改角色图像

仓库已包含动画图集和侧栏头像。修改 `src/cat.js` 后，在装有 Google Chrome 的机器上运行以下命令，重新生成 `src/cat-atlas.png` 和 `src/launcher.png`，再构建插件：

```powershell
python -m pip install playwright Pillow
python src/render_atlas.py
pnpm build
```

### 桌面冒烟测试

在装有华秋 DSH 桌面端、Google Chrome 和 Node.js 的 Windows 桌面会话中运行。测试使用临时 DSH 配置，会移动鼠标并实际拖动小秋。脚本从本目录的上一级读取以下文件：

- `huaqiu-dsh-xiaoqiu-*.tgz`（测试本地改动前，先重新打包）
- `huaqiu-dsh-huaqiu-workbench-themes-*.tgz`
- `dsh-pcb-eda/.smoke/bom_desktop_host.cjs`

在本目录执行：

```powershell
python -m pip install playwright Pillow psutil
python test/desktop_smoke.py
```

测试覆盖插件包启动、主题切换、透明区域的鼠标穿透、拖动与重启后的位置恢复、隐藏状态的持久化、设置页唤醒，以及宿主退出时关闭小秋。
