# Local KiCad plugins

The hardware design workflow delegates drawing to `dsh-kicad-schematic-generation`.
Reference circuit search and part selection live in `dsh-tool-eda-module-search`
and `dsh-tool-part-search`. The KiCad link script masks the retired
generator and standalone selection plugin when built into the installed runtime.

```powershell
pnpm --filter @huaqiu/dsh-kicad-schematic-generation test
node --test scripts/__tests__/kicad-links.test.mjs
```

Use `pnpm link-plugins:kicad` to activate local builds and
`pnpm unlink-plugins:kicad` to restore bundled versions. Restart KiCad
after changing links. Existing scripts importing the removed builder by
path need to be updated before reuse.
