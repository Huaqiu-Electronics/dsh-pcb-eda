import { defineConfig } from 'tsdown'

const rendererBuild = process.env.HQ_ECAD_RENDERER_BUILD

export default defineConfig([{
  entry: { host: './src/manufacturing-host.mjs' }, format: 'esm', platform: 'node',
  outDir: 'lib', clean: false, dts: false, sourcemap: false,
  deps: { alwaysBundle: [/.*/] },
  outputOptions: { entryFileNames: 'host.mjs' },
}, {
  entry: { client: './src/client.tsx' },
  outDir: 'lib',
  ...(rendererBuild ? { alias: { '@huaqiu/ecad-renderer': rendererBuild } } : {}),
  format: 'cjs', platform: 'browser', clean: false, dts: false, sourcemap: false,
  // The structural panel previews the same 3D formats as the document bodies, so
  // it pulls in the STEP reader's emscripten glue: the ModuleLoader can only
  // `require` the platform's own modules, never an npm package, so it has to ride
  // inside this bundle. Its `.wasm` is fetched from the host route at runtime.
  deps: { neverBundle: ['react', 'react-dom', /^react\//], alwaysBundle: [/^@huaqiu\//, 'three', /^three\//, 'occt-import-js', '@deepseek-ai/dsh-util-workspace-path', 'immutable', 'jszip'] },
  outputOptions: {
    entryFileNames: 'client.js',
    banner: 'window.__ModuleLoader__.load({id:"@huaqiu/dsh-engineering-workbench",factory:(require)=>{',
    intro: 'var module={exports:{}};var exports=module.exports;',
    footer: 'return module.exports;}});',
  },
}])
