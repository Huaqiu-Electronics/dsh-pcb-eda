import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: {
    index: './src/index.ts',
    client: './src/client.ts',
    server: './src/server.ts',
    'huaqiu-upload': './src/huaqiu-upload.ts',
  },
  format: ['esm'],
  dts: true,
  deps: { neverBundle: [/^@deepseek-ai\//] },
  outDir: 'lib',
})
