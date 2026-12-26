import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: { client: './src/client/index.tsx' },
  outDir: 'lib',
  format: 'cjs', platform: 'browser', clean: false, dts: false,
  deps: { neverBundle: ['react', /^react\//], alwaysBundle: [/^@huaqiu\/dsh-kicad-review-core(?:\/|$)/] },
  outputOptions: {
    entryFileNames: 'client.js',
    banner: 'window.__ModuleLoader__.load({id:"@huaqiu/dsh-kicad-erc",factory:(require)=>{',
    intro: 'var module={exports:{}};var exports=module.exports;',
    footer: 'return module.exports;}});',
  },
})
