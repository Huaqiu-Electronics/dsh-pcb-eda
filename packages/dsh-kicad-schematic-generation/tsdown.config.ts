import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['./src/index.ts'],
  platform: 'node',
  format: ['esm'],
  target: 'node22',
  dts: true,
  outDir: 'lib',
})
