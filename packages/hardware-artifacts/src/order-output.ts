/** The browser needs the signed URL. The model and its reply only need the order reference. */
export const orderReplyInstruction =
  'On success, include the exact orderUrl as a clickable link in your reply for each order, even if a browser tab opens automatically.'

function orderUrlOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || !('orderUrl' in value)) return undefined
  return typeof value.orderUrl === 'string' ? value.orderUrl : undefined
}

export const orderToolOutput = {
  schema: {},
  presentationMeta(_args: unknown, value: unknown) {
    return { orderUrl: orderUrlOf(value) ?? null }
  },
  render(_args: unknown, value: unknown) {
    const signed = orderUrlOf(value)
    if (signed === undefined) return [{ type: 'text' as const, text: JSON.stringify(value) }]
    const url = new URL(signed)
    url.searchParams.delete('token')
    return [{
      type: 'text' as const,
      text: JSON.stringify({ ...(value as object), orderUrl: url.href }),
    }]
  },
}
