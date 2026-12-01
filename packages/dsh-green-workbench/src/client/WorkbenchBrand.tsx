/**
 * The two brand occupants the sidebar claims: the HQ mark and the workbench
 * wordmark beside it.
 *
 * The wordmark is deliberately not split into two slots — the sidebar asks for
 * one name, and the pair (product, qualifier) is one name typeset at two sizes.
 */

/** Copy for the wordmark. One place, because the skin has no other surface. */
export const WORKBENCH_WORDMARK = {
  name: '华秋经纬',
  tagline: '硬件工作台',
} as const

/**
 * The supplied HQ mark at the size the shell asks for.
 *
 * `flex: none` keeps it square when the brand row is a flex container with a
 * narrow column; without it the mark is the first thing to be squeezed.
 */
export function HuaqiuBrandMark({ size }: { size: number }) {
  return (
    <svg
      aria-hidden="true"
      fill="#c7000b"
      fillRule="evenodd"
      height={size}
      style={{ display: 'block', flex: 'none' }}
      viewBox="0 0 974.25 974.25"
      width={size}
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M865.67,758.67a107,107,0,1,0,107,107A107,107,0,0,0,865.67,758.67Z" />
      <path d="M744.11,0h-514C103.56,0,0,103.56,0,230.14v514C0,870.69,103.56,974.25,230.14,974.25h514c3.34,0,6.66-.06,10-.21a155.66,155.66,0,0,1-40-143.56H230.14a86.63,86.63,0,0,1-86.37-86.37v-514a86.63,86.63,0,0,1,86.37-86.37h514a86.61,86.61,0,0,1,86.37,86.37V714.06a156.93,156.93,0,0,1,35.19-4A155.1,155.1,0,0,1,974,754c.15-3.28.21-6.6.21-9.92v-514C974.25,103.56,870.69,0,744.11,0Z" />
      <polygon points="735.67 735.65 735.67 238.59 591.9 238.59 591.9 415.24 382.39 415.24 382.39 238.59 238.62 238.59 238.62 735.65 382.39 735.65 382.39 559.01 591.9 559.01 591.9 735.65 735.67 735.65" />
    </svg>
  )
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
