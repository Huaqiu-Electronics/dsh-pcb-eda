/** Compare physical identifiers verbatim. Duplicate pad numbers share one connection.
 * Unnumbered mechanical pads are ignored. Exceptions apply only to module assignments.
 */
export function comparePinPads(pins: string[], pads: string[], allowedExtraPads: string[] = []) {
  const pinSet = new Set(pins)
  const padSet = new Set(pads.filter(number => number.trim() !== ''))
  const allowed = new Set(allowedExtraPads)
  const pinNumbers = [...pinSet].sort()
  const padNumbers = [...padSet].sort()
  const missingPads = pinNumbers.filter(pin => !padSet.has(pin))
  const extraPads = padNumbers.filter(pad => !pinSet.has(pad) && !allowed.has(pad))
  const validPins = pinNumbers.length > 0 && pinNumbers.every(number => number.trim() !== '')
  return {
    pinNumbers, padNumbers, missingPads, extraPads, validPins,
    matches: validPins && missingPads.length === 0 && extraPads.length === 0,
  }
}
