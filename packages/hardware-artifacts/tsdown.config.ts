import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: {
    index: './src/index.ts',
    service: './src/service.ts',
    routes: './src/routes.ts',
    // Flat output name: the package's `./dialog` export points at lib/dialog.mjs.
    dialog: './src/toolchain/dialog.ts',
  },
  format: ['esm'],
  dts: true,
  deps: { neverBundle: [/^@deepseek-ai\//] },
  outDir: 'lib',
})
