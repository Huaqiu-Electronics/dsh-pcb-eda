import { defineConfig } from 'tsdown'

/**
 * Two entries, one package: the Loader seat for the Host, and the browser half.
 *
 * The browser half is a CommonJS build wrapped in the Loader's own
 * `window.__ModuleLoader__.load({ id, factory })` shape. `intro` provides the
 * `module`/`exports` pair the CJS output writes into, `footer` returns it as the
 * factory's result, and `require` stays the Loader's — which is why the host
 * packages and React are `neverBundle`: they are resolved by the running
 * application, not copied into this file.
 *
 * The id is repeated in the banner because the Loader reads it from there; the
 * packaging test compares it against `package.json` so the two cannot drift.
 */
const CLIENT_ID = '@huaqiu/dsh-huaqiu-workbench-themes'

export default defineConfig([
  {
    entry: ['./src/index.ts'],
    format: ['esm'],
    dts: true,
    deps: { neverBundle: [/^@deepseek-ai\//] },
    outDir: 'lib',
  },
  {
    name: `${CLIENT_ID}/client`,
    entry: { client: './src/client/index.ts' },
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    loader: { '.png': 'dataurl', '.svg': 'dataurl' },
    dts: false,
    sourcemap: true,
    clean: false,
    deps: { neverBundle: [/^@deepseek-ai\//, 'react', 'react-dom', /^react\//] },
    outputOptions: {
      sourcemapExcludeSources: true,
      entryFileNames: 'client.js',
      banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(CLIENT_ID)}, factory: (require) => {`,
      footer: 'return module.exports; } });',
      intro: 'var module = { exports: {} }; var exports = module.exports;',
    },
  },
])
