import { EcadViewer } from '@huaqiu/ecad-renderer'
import type { EcadDocumentView } from '../../../dsh-hardware-ui/src/client/document/EcadBody'

/** Standalone files use the same complete viewer as project and review pages. */
export function StandaloneEcadBody({ kind, data, filePath }: EcadDocumentView) {
  return <EcadViewer kind={kind} data={data} filePath={filePath} />
}
