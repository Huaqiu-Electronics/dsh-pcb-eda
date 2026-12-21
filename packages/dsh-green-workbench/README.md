# 华秋 DSH 绿油工艺台

`@huaqiu/dsh-green-workbench` 为华秋 DSH Windows 桌面版提供深浅两套绿色配色，覆盖侧栏、对话气泡、按钮和工程面板，并随工作台主题切换。

侧栏左上角不显示任何 Logo（华秋 Logo 与宿主默认的 DeepSeek Logo 均由空占位屏蔽），同行显示「华秋智联」和「硬件工作台」，用字号、字重和留白区分两者。空白会话首页显示「华秋智联」标题和「描述你的硬件构想，从器件选型到电路设计，一站完成。」副标题；首页的 DeepSeek Logo 与「预览版」徽标均不显示。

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

- `src/client/index.ts` 是浏览器侧入口：只注入 `theme` 和 `slots`，占用侧栏的两个品牌位，注册一组颜色令牌并安装一张样式表。皮肤不依赖任何其他插件，`@huaqiu/dsh-ui-theme-huaqiu` 与工程工作台缺席时，对应规则只是匹配不到元素。
- `src/client/tokens.ts` 是令牌层：每个令牌都必须给出 `light` 与 `dark` 两个值，类型上无法只写一个。
- `src/client/workbenchSurfaces.ts` 是需要选择宿主元素的那些规则（侧栏、`.ew-*`、硬件面板）。令牌层只能改变量，选不中元素，所以这张表单独安装、卸载时移除。
- `src/client/WorkbenchBrand.tsx` 提供「华秋智联 / 硬件工作台」字标，以及占用两个品牌图位、不渲染任何图形的 `EmptyBrandMark`。
- `src/client/landingHero.ts` 在空白会话首页写入「华秋智联」标题与「描述你的硬件构想，从器件选型到电路设计，一站完成。」副标题，并隐藏宿主的「预览版」徽标；卸载时还原宿主文案。
- `src/index.ts` 是宿主侧的空实现。DSH 会把 profile 里的每个插件同时插入宿主，只有浏览器表现、没有宿主逻辑的包也需要一个入口。
- `tsdown` 把浏览器侧编译成 CJS，再用 `banner`/`intro`/`footer` 包成 `window.__ModuleLoader__.load({ id, factory })`；加载器仍然从这个包装里读包名，因此包名同时出现在 `tsdown.config.ts` 与 `package.json`，由测试守住两者一致。
