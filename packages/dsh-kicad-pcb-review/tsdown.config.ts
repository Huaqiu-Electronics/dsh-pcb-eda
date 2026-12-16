import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['./src/index.ts'],
  format: ['esm'],
  outDir: 'lib',
  dts: { tsconfig: './tsconfig.json' },
  deps: { neverBundle: [/^@deepseek-ai\//], onlyBundle: ['@huaqiu/kicad-sexpr-parser'] },
})
