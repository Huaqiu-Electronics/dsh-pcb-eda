# prebuilt/

`Xiaoqiu.exe` — the desktop window, compiled from `../src/DesktopPet.cs`.

It is checked in for one reason: the C# compiler this plugin needs (`csc.exe`
from .NET Framework 4, plus the WPF assemblies) only exists on Windows. A
build anywhere else — a Mac, Linux CI — still has to produce a package whose
window exists, so it reuses the binary here instead of silently shipping a
plugin that renders a wake button and opens nothing.

`pnpm build` on Windows is the only thing that writes this file; it recompiles
the exe from source and copies it back, so a change to `DesktopPet.cs` or to
the atlas (`../src/cat-atlas.png`, embedded as the `cat.png` resource) lands
here the next time anyone builds on Windows. Nothing reads it at runtime: it is
copied to `lib/` during the build and shipped from there.
