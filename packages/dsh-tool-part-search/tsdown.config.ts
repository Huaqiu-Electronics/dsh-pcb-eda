import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: { index: './src/index.ts' },
  format: ['esm'], platform: 'node', target: 'node22',
  outDir: 'lib', fixedExtension: true, clean: true,
  dts: true, tsconfig: 'tsconfig.build.json',
  deps: {
    alwaysBundle: ['fflate', '@deepseek-ai/schemastery', '@huaqiu/kicad-plugin-utils'],
    neverBundle: ['kicad-sexpr-parser'],
  },
})
