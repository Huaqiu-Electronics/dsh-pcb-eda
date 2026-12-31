import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { canonicalManifestPath } from './packages.mjs'

/** Check the published runtime artifacts before any package reaches the registry. */
export async function verifyEdgeRelease(manifest = JSON.parse(readFileSync(
  canonicalManifestPath('edge-headless-release-manifest.json'), 'utf8',
)), request = fetch) {
  for (const release of manifest.releases) {
    for (const address of [release.url, release.notesUrl].filter(Boolean)) {
      const url = new URL(address)
      if (url.protocol !== 'https:' || url.hostname.endsWith('.invalid')) {
        throw new Error(`Invalid release URL ${address}`)
      }
    }
    if (release.notesUrl) {
      const notes = await request(release.notesUrl, { method: 'HEAD', signal: AbortSignal.timeout(30000) })
      if (!notes.ok) throw new Error(`Release notes returned HTTP ${notes.status}`)
    }
    const response = await request(release.url, { signal: AbortSignal.timeout(900000) })
    if (!response.ok || !response.body) throw new Error(`Runtime returned HTTP ${response.status}`)
    const hash = createHash('sha256')
    let bytes = 0
    for await (const chunk of response.body) {
      hash.update(chunk)
      bytes += chunk.length
    }
    if (release.sizeBytes !== undefined && release.sizeBytes !== bytes) {
      throw new Error(`Runtime size mismatch for ${release.url}`)
    }
    if (hash.digest('hex') !== release.sha256.toLowerCase()) {
      throw new Error(`Runtime SHA-256 mismatch for ${release.url}`)
    }
  }
}
