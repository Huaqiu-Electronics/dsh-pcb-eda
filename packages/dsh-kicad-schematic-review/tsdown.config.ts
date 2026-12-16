import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['./src/index.ts'],
  format: ['esm'],
  dts: { tsconfig: './tsconfig.json' },
  deps: { neverBundle: [/^@deepseek-ai\//] },
  outDir: 'lib',
})
