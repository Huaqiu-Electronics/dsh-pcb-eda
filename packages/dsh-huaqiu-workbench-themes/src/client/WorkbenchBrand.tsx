import lightMark from './assets/mark-light.png'
import darkMark from './assets/mark-dark.png'

export const BRAND_PRIORITY = -1000

export function WorkbenchMark() {
  return (
    <span className="hq-workbench-mark" aria-hidden="true">
      <img src={lightMark} alt="" />
      <img src={darkMark} alt="" />
    </span>
  )
}

export function WorkbenchWordmark() {
  return <span className="hq-workbench-wordmark">华秋智联 EE Studio</span>
}

// Occupy the hero slot so the host's default mark stays out of the headline.
export function EmptyBrandMark(): null {
  return null
}
