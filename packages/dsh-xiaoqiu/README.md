# 华秋 DSH 桌面伙伴「小秋」

`@huaqiu/dsh-xiaoqiu` 1.1.0 是独立的 Windows 桌面插件，可以和华秋外观插件、工程工作台插件搭配安装。DSH 启动后，小秋出现在桌面右下方，最小化工作台后也可以继续互动。

工作台左侧栏底部的小秋图标可随时唤醒桌面伙伴。右键点击桌面小秋，选择「隐藏小秋」，它会在本次使用中保持隐藏。点击工作台图标，小秋会在原处挥爪回应。

按住小秋可拖到其他应用上方或另一台显示器。松开后保存位置。单击摸头，双击跳跃，右键可打盹或回到主屏。小秋会看向附近的指针，空闲时眨眼、摆尾或睡觉；任务运行时捧起电路板，等待确认时举爪。提示文字和菜单跟随 DSH 的深浅主题。关闭 Windows 的动画效果后仍保留各状态的静态姿势。

## 安装与卸载

在存放离线包的目录打开 PowerShell。使用工作台插件管理页时，选择 `huaqiu-dsh-xiaoqiu-1.1.0.tgz` 并启用即可。命令行安装使用下列命令，修改后重启 DSH。

```powershell
$cli = Join-Path $env:LOCALAPPDATA 'Programs\Huaqiu Electronic Design Agent Platform\resources\runtime\cli\bin\dsh.cmd'
& $cli plugin --profile desktop add --offline --ignore-scripts (Resolve-Path '.\huaqiu-dsh-xiaoqiu-1.1.0.tgz').Path
```

在桌面配置的插件列表启用 `@huaqiu/dsh-xiaoqiu`。现有的 `@huaqiu/dsh-green-workbench` 继续负责外观。若曾安装同名的旧版小秋 0.4.0，应先恢复此前使用的外观插件版本。卸载桌面伙伴时只移除下列包。

```powershell
& $cli plugin --profile desktop remove '@huaqiu/dsh-xiaoqiu'
```

桌面窗口随 DSH 宿主退出。位置保存在 `~/.hq-edge/plugin-data/dsh-xiaoqiu/position.txt`，支持用绝对路径环境变量 `HQ_EDGE_HOME` 指定数据根目录。

## 构建和打包

在本目录运行 `npm run build`，使用 Windows 自带的 .NET Framework 编译器生成桌面程序。运行 `npm pack --pack-destination ..` 生成独立离线包。动画图集随源码提供；修改角色绘制后，用安装了 Playwright 的 Python 运行 `python src/render_atlas.py` 重新渲染。
