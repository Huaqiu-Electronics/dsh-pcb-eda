import { defineConfig } from 'tsdown'

const CLIENT_ID = '@huaqiu/dsh-plugin-market'

export default defineConfig([
  {
    // Node half: the marketplace client, artifact verification, staging and the
    // HTTP surface the browser half talks to.
    entry: ['./src/index.ts'],
    format: ['esm'],
    dts: true,
    deps: { neverBundle: [/^@deepseek-ai\//] },
    outDir: 'lib',
  },
  {
    // Browser half: DSH client-module bundle (classic script, self-registering).
    name: `${CLIENT_ID}/client`,
    entry: { client: './src/client/index.tsx' },
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    dts: false,
    sourcemap: true,
    clean: false,
    deps: {
      // `react` and `react-dom` (including subpaths such as `react-dom/client`)
      // are provided by the DSH client runtime. Bundling them would ship a
      // second React instance, whose hooks cannot interoperate with the shell's.
      neverBundle: [/^@deepseek-ai\//, /^react(-dom)?(\/|$)/],
      // The shared family sidebar-entry helper is a plain library module.
      alwaysBundle: [/^@huaqiu\/dsh-sidebar-entry$/],
    },
    outputOptions: {
      entryFileNames: 'client.js',
      banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(CLIENT_ID)}, factory: (require) => {`,
      footer: 'return module.exports; } });',
      intro: 'var module = { exports: {} }; var exports = module.exports;',
    },
  },
])
