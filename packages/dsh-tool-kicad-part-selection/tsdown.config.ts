import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: { index: './src/index.ts' },
  format: ['esm'], platform: 'node', target: 'node22',
  outDir: 'lib', fixedExtension: false, clean: true,
  dts: true, tsconfig: 'tsconfig.build.json',
  deps: {
    alwaysBundle: ['@deepseek-ai/schemastery', '@huaqiu/kicad-plugin-utils'],
    neverBundle: ['kicad-sexpr-parser'],
  },
})
