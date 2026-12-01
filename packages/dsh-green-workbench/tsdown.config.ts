import { defineConfig } from 'tsdown'

/**
 * The browser half is a hand-authored `window.__ModuleLoader__` script, not a
 * module: it is written against the Loader's own `require`, closed over the
 * whole theme it installs, and shipped byte for byte. Bundling it would wrap it
 * a second time in a module factory, so the build copies it and only compiles
 * the node-half seat.
 */
export default defineConfig({
  entry: ['./src/index.ts'],
  format: ['esm'],
  dts: true,
  outDir: 'lib',
  copy: [{ from: 'src/client.js', to: 'lib' }],
})
