import { defineConfig } from 'tsdown'

export default defineConfig([
  {
    entry: {
      index: './src/index.ts',
      'kicad-parse': './src/kicad-parse.ts',
    },
    format: ['esm'],
    platform: 'node',
    target: 'node22',
    outDir: 'lib',
    fixedExtension: true,
    clean: true,
    dts: true,
    tsconfig: 'tsconfig.build.json',
    deps: { neverBundle: ['@deepseek-ai/dsh-tools', '@huaqiu/kicad-sexpr-parser'] },
  },
  {
    entry: { client: './src/client.ts' },
    format: ['esm'],
    platform: 'neutral',
    target: 'es2022',
    outDir: 'lib',
    fixedExtension: true,
    clean: false,
    dts: true,
    tsconfig: 'tsconfig.build.json',
  },
])
