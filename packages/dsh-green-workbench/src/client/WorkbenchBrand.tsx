/**
 * The sidebar brand occupant the skin claims.
 *
 * The wordmark is deliberately not split into two slots — the sidebar asks for
 * one name, and the pair (product, qualifier) is one name typeset at two sizes.
 * The mark slot is also claimed, but with an empty occupant: leaving it free
 * would let the host fall back to its own fish logo.
 */

/** Copy for the wordmark. One place, because the skin has no other surface. */
export const WORKBENCH_WORDMARK = {
  name: '华秋智联',
  tagline: '硬件工作台',
} as const

/**
 * Priority that shadows every default (0) mark registration. Both the sidebar
 * and hero brand-mark slots are single cells, so the lowest priority renders.
 */
export const NO_LOGO_PRIORITY = -1000

/**
 * Empty occupant for both brand-mark slots: it suppresses the host's fallback
 * logo without leaving a gap in the slot registry.
 */
export function EmptyBrandMark(): null {
  return null
}

/**
 * Product name and qualifier, sized and coloured by the skin's stylesheet
 * (`.hq-workbench-wordmark`) rather than by inline styles — the same sheet has
 * to widen the host's brand row to fit the longer name, which an element style
 * cannot reach.
 */
export function WorkbenchWordmark() {
  return (
    <span className="hq-workbench-wordmark">
      <strong>{WORKBENCH_WORDMARK.name}</strong>
      <small>{WORKBENCH_WORDMARK.tagline}</small>
    </span>
  )
}
