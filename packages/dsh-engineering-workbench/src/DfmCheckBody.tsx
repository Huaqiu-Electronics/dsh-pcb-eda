/** Per-board DFM check tabs share one serialized native-window lifecycle. */
import { DfmPanel, type DfmPanelProps } from './DfmPanel'

export type DfmCheckBodyProps = DfmPanelProps

export function DfmCheckBody(props: DfmCheckBodyProps) {
  return <DfmPanel {...props} perBoard />
}
