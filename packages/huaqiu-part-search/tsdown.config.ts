import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: { index: './src/index.ts' },
  format: ['esm'], platform: 'node', target: 'node18',
  outDir: 'lib', fixedExtension: true, clean: true,
  dts: true, tsconfig: 'tsconfig.build.json',
})
