# @huaqiu/dsh-ui-theme-huaqiu

华秋 DSH 的「绿油工艺台」皮肤。浅色外观采用阻焊绿侧栏、暖纸色工作区与铜色细节，深色外观采用深松绿。外观随 dsh 的明暗设置切换。

侧栏底部的甲虫是工位宠物「铜豆」。点它打开小窗，再点触角和它打招呼。按 Esc、点击关闭按钮或点到窗外均可收起。它支持键盘操作，开启系统减少动态效果时以文字回应。角色图已嵌入浏览器包，可离线显示。

## Install

本仓库的 Hardware Engineering 组合包已经挂载此主题。构建定制产品时，从同一工作区构建并打包此主题即可。在单独的 Web profile 试用本地归档时，可运行下列命令并重启该 profile。已有组合包的 profile 应更新其主题依赖，以免重复注册同一个主题行。

```powershell
dsh plugin --profile web add file:C:/Downloads/huaqiu-dsh-ui-theme-huaqiu-<version>.tgz
```

Restart the Web profile after installing. Remove it with:

```powershell
dsh plugin --profile web remove @huaqiu/dsh-ui-theme-huaqiu
```

## Implementation

The Bundle disables the built-in `ui-brand-official` row and adds this package as the final Web presentation layer. It overrides theme tokens through `ctx.theme`, fills the sidebar and blank-session brand slots, and registers Copperbean in `sidebar.footer.action`. A disposable stylesheet supplies the sidebar contrast, engineering navigation and pet motion. A reversible `MutationObserver` adapts the stock blank-session headline and preview badge after React renders.

The title adapter recognizes the shipped Chinese and English headline plus preview-badge pair. If an upstream UI changes that markup, the package retains its palette and HQ marks but leaves the unrelated page text unchanged.
