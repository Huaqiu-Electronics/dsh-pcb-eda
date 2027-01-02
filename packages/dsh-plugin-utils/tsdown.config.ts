import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: {
    index: './src/index.ts',
    client: './src/client.ts',
    server: './src/server.ts',
    'huaqiu-upload': './src/huaqiu-upload.ts',
    'workspace-files': './src/workspace-files.ts',
  },
  format: ['esm'],
  dts: true,
  deps: { neverBundle: [/^@deepseek-ai\/(?!dsh-util-workspace-path$)/], alwaysBundle: ['@deepseek-ai/dsh-util-workspace-path'] },
  outDir: 'lib',
})
