# Huaqiu EE Studio workbench themes

`@huaqiu/dsh-huaqiu-workbench-themes` replaces `@huaqiu/dsh-green-workbench` in the hardware engineering bundle. The DSH Appearance setting controls both palettes, including system appearance. The standalone patch uses the same row ID as the bundle.

- [Light · 硬件工作台](https://pixso.cn/app/design/Wy_lBrPreOOGvOIoQGTORA?item-id=4:1) supplies the warm neutral palette, red mark and circuit traces.
- [Dark · 深空轨道](https://pixso.cn/app/design/Wy_lBrPreOOGvOIoQGTORA?item-id=3:1) supplies the blue palette, white mark, starfield and board artwork.

The Pixso frames contain no named styles or variables. The paired DSH tokens in `src/client/tokens.ts` map the reference colors to host roles. The artwork in `src/client/assets` comes from the Pixso export, the embedded images in the dark preview and the supplied hardware icon set. The build embeds the assets in the client bundle.

The browser plugin uses the theme and slot services. Its stylesheet handles the shell, composer, rail and engineering panels. The dark sidebar's backdrop blur sits on a sidebar-column `::before` pseudo-element rather than the column itself, because `backdrop-filter` on an ancestor traps `position: fixed` Windows caption controls (sidebar toggle and collapsed New Session) inside the column. The hero observer sets the host-owned title and marks the preview badge for hiding. Unloading removes the theme layer, slots and sheet and restores the title.

Run `pnpm build` and `pnpm test` in this package. For the bundled Web profile, run `pnpm launch-dsh:standalone` from the repository root.
