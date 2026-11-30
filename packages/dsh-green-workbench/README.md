# 绿油工艺台 · 铜豆

`@huaqiu/dsh-green-workbench` 0.1.1 为华秋 DSH 桌面版提供绿油工艺台主题和侧栏宠物「铜豆」。点击侧栏底部的小甲虫可展开互动面板，按 Esc 收起。可以和提供「设计」「评审」「制造」页面的 `@huaqiu/dsh-engineering-workbench` 一起使用。

## 安装

适用于已启用 `@huaqiu/hardware-engineering` 的华秋 Windows 桌面版。在存放安装包的目录打开 PowerShell，调用桌面版自带的插件管理器。

```powershell
$cli = Join-Path $env:LOCALAPPDATA 'Programs\Huaqiu Electronic Design Agent Platform\resources\runtime\cli\bin\dsh.cmd'
& $cli plugin --profile desktop add --offline --ignore-scripts (Resolve-Path '.\huaqiu-dsh-green-workbench-0.1.1.tgz').Path
```

完全退出并重新打开工作台后生效。卸载此外观包并重启，可恢复内置华秋外观。
