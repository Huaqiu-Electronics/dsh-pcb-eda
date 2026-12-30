/** The workbench DFM destination uses the same native owner as per-board checks. */
import { DfmPanel, type DfmPanelProps } from './DfmPanel'

export type DfmProps = DfmPanelProps

export function Dfm(props: DfmProps) {
  return <DfmPanel {...props} perBoard={false} />
}
