/**
 * Node-side Loader seat for a browser-only presentation plugin.
 *
 * DSH inserts every plugin named in the profile into the Host as well as the
 * browser, so a package that contributes nothing but theme CSS still needs an
 * entry point there. It is a separate file rather than a guard inside the
 * browser half on purpose: the Loader must never evaluate `client.js` in Node,
 * where `window.__ModuleLoader__` does not exist.
 *
 * @module @huaqiu/dsh-huaqiu-workbench-themes
 */

/** The package contributes only browser-side presentation, so Host does nothing. */
export function apply(): void {}
