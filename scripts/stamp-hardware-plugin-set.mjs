/** Stamp the active product bundle's feedback row from the canonical plugin-set identity. */
import { readFileSync, writeFileSync } from 'node:fs'
const root = new URL('../', import.meta.url)
const manifest = JSON.parse(readFileSync(new URL('release-manifest/plugins-release-manifest.json', root), 'utf8'))
const pluginSetVersion = manifest.pluginSetVersion
if (typeof pluginSetVersion !== 'string' || !/^[0-9A-Za-z][0-9A-Za-z.+-]*$/.test(pluginSetVersion)) throw new Error('Missing canonical pluginSetVersion')
const patch = new URL('packages/hardware-engineering/cordis.patch.yml', root)
const source = readFileSync(patch, 'utf8').replace(/\r\n/g, '\n')
const row = /(    - id: huaqiu-feedback\n      name: '@huaqiu\/dsh-feedback'\n      inject: \['webServer', 'tools'\]\n)(?:      config:\n        pluginSetVersion: '[^']*'\n)?/
if (!row.test(source)) throw new Error('Cannot find the product-owned feedback row to stamp')
const stamped = source.replace(row, `$1      config:\n        pluginSetVersion: '${pluginSetVersion}'\n`)
if (stamped !== source) writeFileSync(patch, stamped)
console.log(`Feedback plugin-set stamp: ${pluginSetVersion}`)
