/** The Desktop host adds the current login token when the user opens the reference. */
export const orderReplyInstruction =
  'On success, include the exact orderUrl as a clickable link in your reply for each order, even if a browser tab opens automatically.'

export const orderToolOutput = {
  schema: {},
  render(_args: unknown, value: unknown) {
    return [{ type: 'text' as const, text: JSON.stringify(value) }]
  },
}
