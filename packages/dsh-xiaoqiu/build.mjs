/**
 * Assemble the three halves of the desktop companion.
 *
 * The package is not one artifact but three, and each has its own toolchain:
 *
 *   lib/host.mjs       copied — the Host seat is a module DSH's Loader reads
 *   lib/client.js      rendered — one placeholder is replaced with the portrait
 *   lib/Xiaoqiu.exe    compiled — C# against WPF, by the compiler Windows ships
 *
 * Only the third needs Windows. Copying and rendering the two JavaScript halves
 * is platform-independent, so a checkout elsewhere can still build, test and
 * publish everything except the window itself; in that case the last binary a
 * Windows build produced is reused from `prebuilt/`, and a build *on* Windows
 * replaces it. That keeps one source of truth for the code while making "did
 * someone run this on a Mac" unable to silently ship a package whose window is
 * missing.
 */
import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'

const dir = fileURLToPath(new URL('.', import.meta.url))
const lib = join(dir, 'lib')
const src = join(dir, 'src')
const prebuilt = join(dir, 'prebuilt', 'Xiaoqiu.exe')

const exists = (path) => access(path).then(() => true, () => false)

await mkdir(lib, { recursive: true })

// ── Host seat ──────────────────────────────────────────────────────────────
await copyFile(join(src, 'host.mjs'), join(lib, 'host.mjs'))

// ── Browser half ───────────────────────────────────────────────────────────
// The portrait rides inside the bundle as a data URL: a client module the
// Loader requires cannot fetch an asset URL from the plugin's install
// directory, so the image has to be part of the script.
const client = await readFile(join(src, 'client.js'), 'utf8')
const portrait = await readFile(join(src, 'launcher.png'))
const PLACEHOLDER = '__XIAOQIU_PORTRAIT__'
if (!client.includes(PLACEHOLDER)) {
  throw new Error(`src/client.js no longer carries the ${PLACEHOLDER} placeholder`)
}
// Every use is inlined, not just the first: the settings section shows the
// portrait twice (the header, and the icon inside the wake button), and a
// string `replace` leaves the second one rendering a broken image.
const rendered = client.split(PLACEHOLDER).join(`data:image/png;base64,${portrait.toString('base64')}`)
if (rendered.includes(PLACEHOLDER)) {
  throw new Error('a portrait placeholder survived rendering')
}
await writeFile(join(lib, 'client.js'), rendered)

// ── Desktop window ─────────────────────────────────────────────────────────
// `csc.exe` from .NET Framework 4 is the only compiler this needs; it is part
// of Windows, so no SDK, no NuGet and no MSBuild are involved.
const framework = join(process.env.WINDIR || 'C:/Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319')
const compiler = join(framework, 'csc.exe')

if (process.platform === 'win32' && (await exists(compiler))) {
  // The assembly version follows the package version, so a released exe cannot
  // claim a release the package does not have. The attribute lives in the
  // source; the rewrite happens in a copy, never in the file itself.
  const manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
  const version = `${String(manifest.version).split('-')[0]}.0`
  const stamp = await mkdtemp(join(tmpdir(), 'xiaoqiu-'))
  const source = (await readFile(join(src, 'DesktopPet.cs'), 'utf8')).replace(
    /AssemblyVersion\("[^"]*"\)/,
    `AssemblyVersion("${version}")`,
  )
  const compiled = join(stamp, 'DesktopPet.cs')
  await writeFile(compiled, source)

  const references = ['WindowsBase', 'PresentationFramework', 'PresentationCore']
    .map((name) => `/reference:${join(framework, 'WPF', `${name}.dll`)}`)
  try {
    execFileSync(compiler, [
      '/nologo', '/target:winexe', '/platform:anycpu', '/optimize+', '/utf8output', '/codepage:65001',
      '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll', '/reference:System.Xaml.dll',
      ...references,
      `/win32manifest:${join(src, 'desktop.manifest')}`,
      `/resource:${join(src, 'cat-atlas.png')},cat.png`,
      `/out:${join(lib, 'Xiaoqiu.exe')}`,
      compiled,
    ], { cwd: dir, stdio: 'inherit', windowsHide: true })
  } finally {
    await rm(stamp, { recursive: true, force: true })
  }
  // Refresh the binary the next non-Windows build will reuse.
  await mkdir(join(dir, 'prebuilt'), { recursive: true })
  await copyFile(join(lib, 'Xiaoqiu.exe'), prebuilt)
  console.log(`xiaoqiu: compiled lib/Xiaoqiu.exe (assembly version ${version})`)
} else if (await exists(prebuilt)) {
  await copyFile(prebuilt, join(lib, 'Xiaoqiu.exe'))
  console.log('xiaoqiu: not on Windows — reused prebuilt/Xiaoqiu.exe; run pnpm build on Windows to refresh it')
} else {
  // Deleting nothing is deliberate: a lib/Xiaoqiu.exe from an earlier Windows
  // build is still the best available binary. Only a checkout that never had
  // one ends up with a package that renders the wake button but opens no window.
  console.warn('xiaoqiu: no Windows compiler and no prebuilt/Xiaoqiu.exe — the desktop window will be missing')
}
