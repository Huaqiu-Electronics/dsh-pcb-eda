import { defineConfig } from 'tsdown'
const CLIENT_ID = '@huaqiu/dsh-feedback'
export default defineConfig([
  { entry: ['./src/index.ts'], format: ['esm'], dts: true, deps: { neverBundle: [/^@deepseek-ai\//] }, outDir: 'lib' },
  {
    name: `${CLIENT_ID}/client`, entry: { client: './src/client/index.tsx' }, outDir: 'lib',
    format: 'cjs', platform: 'browser', dts: false, sourcemap: true, clean: false,
    deps: {
      neverBundle: [/^@deepseek-ai\//, /^react(-dom)?(\/|$)/],
      // These are plain browser libraries, not registered DSH client modules.
      // Leaving them external prevents the entire plugin from activating.
      alwaysBundle: [/^@huaqiu\/dsh-sidebar-entry$/, /^@huaqiu\/dsh-tool-uncollapse$/],
    },
    outputOptions: {
      entryFileNames: 'client.js',
      banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(CLIENT_ID)}, factory: (require) => {`,
      footer: 'return module.exports; } });', intro: 'var module = { exports: {} }; var exports = module.exports;',
    },
  },
])
