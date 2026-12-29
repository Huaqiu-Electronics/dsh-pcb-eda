/**
 * Inline line icons used by the Plugin Market page.
 *
 * Hand-written instead of importing an icon package: the browser bundle ships
 * as one classic script, and a handful of 24px stroke glyphs is all this page
 * needs. Every glyph inherits `currentColor` and accepts the usual SVG props.
 *
 * @module @huaqiu/dsh-plugin-market/client/icons
 */
import type { ReactNode, SVGProps } from 'react'

export type IconProps = Omit<SVGProps<SVGSVGElement>, 'children'> & { readonly size?: number }

function Glyph({ size = 16, children, ...rest }: IconProps & { readonly children: ReactNode }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  )
}

export function SearchIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </Glyph>
  )
}

export function RefreshIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M8 16H3v5" />
    </Glyph>
  )
}

export function PlusIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </Glyph>
  )
}

export function MarketIcon({ size = 16 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" fillRule="evenodd" d="M1.5 8.814Q1.5 5.216 5.098 5.216H6.347Q6.405 1.5 10.191 1.5Q11.722 1.5 12.807 2.459Q13.996 3.512 14.035 5.216H15.186Q18.784 5.216 18.784 8.814V9.965Q22.5 10.023 22.5 13.809Q22.5 17.595 18.784 17.653V18.902Q18.784 22.5 15.186 22.5H12.486Q12.262 22.5 12.055 22.414Q11.849 22.329 11.69 22.17Q11.532 22.012 11.447 21.806Q11.361 21.599 11.361 21.375Q11.361 21.231 11.397 21.092Q11.707 19.898 11.226 19.277Q10.844 18.784 10.142 18.784Q9.44 18.784 9.058 19.277Q8.577 19.898 8.887 21.092Q8.943 21.309 8.912 21.531Q8.881 21.752 8.768 21.945Q8.654 22.138 8.476 22.273Q8.297 22.408 8.08 22.464Q7.941 22.5 7.798 22.5H5.098Q1.5 22.5 1.5 18.902V16.202Q1.5 15.978 1.586 15.772Q1.671 15.565 1.83 15.407Q1.988 15.249 2.194 15.163Q2.401 15.077 2.625 15.077Q2.769 15.077 2.908 15.113Q4.102 15.423 4.723 14.942Q5.216 14.56 5.216 13.858Q5.216 13.156 4.723 12.774Q4.102 12.293 2.908 12.603Q2.691 12.659 2.469 12.628Q2.248 12.597 2.055 12.484Q1.862 12.371 1.727 12.192Q1.592 12.013 1.536 11.797Q1.5 11.658 1.5 11.514ZM3.75 8.814V10.228Q5.098 10.219 6.101 10.996Q7.466 12.053 7.466 13.858Q7.466 15.663 6.101 16.721Q5.098 17.497 3.75 17.489V18.902Q3.75 20.25 5.098 20.25H6.511Q6.503 18.902 7.279 17.899Q8.337 16.534 10.142 16.534Q11.947 16.534 13.004 17.899Q13.781 18.902 13.772 20.25H15.186Q16.534 20.25 16.534 18.902V16.38Q16.534 16.221 16.578 16.068Q16.64 15.853 16.779 15.679Q16.919 15.504 17.115 15.395Q17.311 15.287 17.533 15.262Q17.755 15.237 17.97 15.299Q18.332 15.404 18.667 15.404Q20.25 15.404 20.25 13.809Q20.25 12.214 18.667 12.214Q18.332 12.214 17.97 12.318Q17.818 12.362 17.659 12.362Q17.435 12.362 17.228 12.277Q17.021 12.191 16.863 12.033Q16.705 11.874 16.619 11.668Q16.534 11.461 16.534 11.237V8.814Q16.534 7.466 15.186 7.466H12.763Q12.604 7.466 12.451 7.422Q12.236 7.36 12.061 7.221Q11.886 7.081 11.778 6.885Q11.67 6.689 11.645 6.467Q11.62 6.245 11.682 6.03Q11.786 5.668 11.786 5.333Q11.786 3.75 10.191 3.75Q8.596 3.75 8.596 5.333Q8.596 5.654 8.704 6.04Q8.745 6.188 8.745 6.341Q8.745 6.565 8.659 6.772Q8.573 6.979 8.415 7.137Q8.257 7.295 8.05 7.381Q7.844 7.466 7.62 7.466H5.098Q3.75 7.466 3.75 8.814Z" />
    </svg>
  )
}

export function ShareIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <path d="m8.59 13.51 6.83 3.98" />
      <path d="m15.41 6.51-6.82 3.98" />
    </Glyph>
  )
}

export function ChevronLeftIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="m15 18-6-6 6-6" />
    </Glyph>
  )
}

export function CheckIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M20 6 9 17l-5-5" />
    </Glyph>
  )
}

export function CheckCircleIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="m9 12 2 2 4-4" />
    </Glyph>
  )
}

export function XIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </Glyph>
  )
}

export function FileTextIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
      <path d="M14 2v4a2 2 0 0 0 2 2h4" />
      <path d="M10 9H8" />
      <path d="M16 13H8" />
      <path d="M16 17H8" />
    </Glyph>
  )
}

export function InfoIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </Glyph>
  )
}

export function ClockIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6v6l4 2" />
    </Glyph>
  )
}

export function PackageIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="m7.5 4.27 9 5.15" />
      <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
      <path d="m3.3 7 8.7 5 8.7-5" />
      <path d="M12 22V12" />
    </Glyph>
  )
}

export function ArrowUpRightIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M7 7h10v10" />
      <path d="M7 17 17 7" />
    </Glyph>
  )
}

export function AlertCircleIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 8v4" />
      <path d="M12 16h.01" />
    </Glyph>
  )
}

export function SparklesIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M9.94 3.6a.5.5 0 0 1 .94 0l1.2 3.3a1 1 0 0 0 .6.6l3.3 1.2a.5.5 0 0 1 0 .94l-3.3 1.2a1 1 0 0 0-.6.6l-1.2 3.3a.5.5 0 0 1-.94 0l-1.2-3.3a1 1 0 0 0-.6-.6l-3.3-1.2a.5.5 0 0 1 0-.94l3.3-1.2a1 1 0 0 0 .6-.6Z" />
      <path d="M18 14v4" />
      <path d="M16 16h4" />
    </Glyph>
  )
}

export function UploadIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m17 8-5-5-5 5" />
      <path d="M12 3v12" />
    </Glyph>
  )
}

export function TrashIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </Glyph>
  )
}

export function DownloadIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m7 10 5 5 5-5" />
      <path d="M12 15V3" />
    </Glyph>
  )
}

export function UserIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </Glyph>
  )
}

export function AlertTriangleIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </Glyph>
  )
}

export function ArrowUpCircleIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="m16 12-4-4-4 4" />
      <path d="M12 16V8" />
    </Glyph>
  )
}

export function LayersIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z" />
      <path d="m22 12.5-9.17 4.16a2 2 0 0 1-1.66 0L2 12.5" />
      <path d="m22 17.5-9.17 4.16a2 2 0 0 1-1.66 0L2 17.5" />
    </Glyph>
  )
}

export function MoreHorizontalIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
      <circle cx="5" cy="12" r="1" />
    </Glyph>
  )
}

export function CopyIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </Glyph>
  )
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="m6 9 6 6 6-6" />
    </Glyph>
  )
}

export function FilterIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M3 4h18l-7 8v6l-4 2v-8L3 4z" />
    </Glyph>
  )
}

export function GridIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </Glyph>
  )
}

export function ListIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d="M8 6h13M8 12h13M8 18h13" />
      <path d="M3 6h.01M3 12h.01M3 18h.01" />
    </Glyph>
  )
}

export function DotsVerticalIcon(props: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={props.size ?? 16}
      height={props.size ?? 16}
      viewBox="0 0 24 24"
      fill="currentColor"
      stroke="none"
      aria-hidden="true"
      focusable="false"
      className={props.className}
    >
      <circle cx="12" cy="5" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="12" cy="19" r="1.75" />
    </svg>
  )
}
