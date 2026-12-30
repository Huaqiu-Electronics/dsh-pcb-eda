import type { AuthClient } from '../client.js'
import type { ResetGrantsView } from '../lib.js'

/**
 * A reset must stay bound to the ID the user confirmed. A failed transport
 * response is ambiguous: the upstream may already have consumed that grant.
 * Refresh the inventory even on failure, but never infer success from a
 * changed first pending ID (ordering and other sessions can change it too).
 */
export async function redeemResetGrant(
  auth: AuthClient['auth'],
  grantId: number,
): Promise<{ redeemed: boolean; grants: ResetGrantsView | null }> {
  let redeemed = false
  try {
    const result = await auth.useResetGrant(grantId)
    redeemed = result?.grantId === grantId
  } catch {
    // A lost response does not prove that the grant remains pending.
  }

  let grants: ResetGrantsView | null = null
  try {
    grants = await auth.getResetGrants()
  } catch {
    // Invalidate the old inventory when the fresh read fails.
  }
  return { redeemed, grants }
}
