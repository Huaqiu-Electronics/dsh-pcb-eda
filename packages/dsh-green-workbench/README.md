# 华秋 DSH 绿油工艺台

`@huaqiu/dsh-green-workbench` 为华秋 DSH Windows 桌面版提供深浅两套绿色配色，覆盖侧栏、对话气泡、按钮和工程面板，并随工作台主题切换。

侧栏左上角显示华秋 Logo，右侧同行显示「华秋经纬」和「硬件工作台」，用字号、字重和留白区分两者。

## 安装

在插件源码目录打开 PowerShell，构建安装包并使用华秋桌面版自带的 CLI 安装。

```powershell
pnpm build
pnpm pack

$cli = Join-Path $env:LOCALAPPDATA 'Programs\Huaqiu Electronic Design Agent Platform\resources\runtime\cli\bin\dsh.cmd'
& $cli plugin --profile desktop add --offline --ignore-scripts (Resolve-Path '.\huaqiu-dsh-green-workbench-*.tgz').Path
```

完全退出并重新打开华秋 DSH 后，即可查看工作台配色和工程面板样式。

## 源码与发布

本仓库的 `packages/dsh-green-workbench` 是该插件唯一的源码与发布位置，独立仓库已并入。

- `src/client.js` 是浏览器侧的 `ModuleLoader` 脚本，手写成一段自执行主题注入，构建时原样复制到 `lib/client.js`：它已经自带加载器包装，再走一次打包会被包成模块工厂。
- `src/index.ts` 是宿主侧的空实现。DSH 会把 profile 里的每个插件同时插入宿主，只有浏览器表现、没有宿主逻辑的包也需要一个入口。
- `pnpm build` 一次产出两者（`tsdown` 编译宿主入口，并复制浏览器脚本）。
