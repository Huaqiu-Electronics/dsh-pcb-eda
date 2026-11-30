import { defineConfig } from 'tsdown'

export default defineConfig([{
  entry: { host: './src/manufacturing-host.mjs' }, format: 'esm', platform: 'node',
  outDir: 'lib', clean: false, dts: false, sourcemap: false,
  deps: { alwaysBundle: [/.*/] },
  outputOptions: { entryFileNames: 'host.mjs' },
}, {
  entry: { client: './src/client.tsx' },
  outDir: 'lib',
  format: 'cjs', platform: 'browser', clean: false, dts: false, sourcemap: false,
  deps: { neverBundle: ['react', 'react-dom', /^react\//], alwaysBundle: [/^@huaqiu\//, 'three', /^three\//, 'immutable', 'jszip'] },
  outputOptions: {
    entryFileNames: 'client.js',
    banner: 'window.__ModuleLoader__.load({id:"@huaqiu/dsh-engineering-workbench",factory:(require)=>{',
    intro: 'var module={exports:{}};var exports=module.exports;',
    footer: 'return module.exports;}});',
  },
}])
