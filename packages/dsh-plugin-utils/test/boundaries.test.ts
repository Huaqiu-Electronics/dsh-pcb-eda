import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/** Source text with comments removed, so prose about `window.dshDesktop` cannot fail a code rule. */
function code(name: string): string {
  const text = readFileSync(new URL(`../src/${name}.ts`, import.meta.url), 'utf8')
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

describe('entrypoint boundaries', () => {
  it('keeps the shared root, server and upload entries free of browser and Node globals', () => {
    for (const name of ['index', 'server', 'huaqiu-upload']) {
      const source = code(name)
      expect(source, `${name} must not read a browser global`).not.toMatch(/\b(?:window|document|navigator|localStorage)\s*\./)
      expect(source, `${name} must not import Electron`).not.toMatch(/from\s+['"]electron['"]/)
      expect(source, `${name} must not depend on a Node builtin`).not.toMatch(/from\s+['"]node:/)
    }
  })

  it('keeps the client entry free of Node builtins and Electron imports', () => {
    const source = code('client')
    expect(source).not.toMatch(/from\s+['"]node:/)
    expect(source).not.toMatch(/from\s+['"]electron['"]/)
  })

  it('does not bundle anything from the DSH application', () => {
    for (const name of ['index', 'server', 'client', 'huaqiu-upload']) {
      expect(code(name), `${name} must stay free of @deepseek-ai imports`).not.toMatch(/from\s+['"]@deepseek-ai\//)
    }
  })
})
