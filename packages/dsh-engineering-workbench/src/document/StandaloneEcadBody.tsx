import { EcadViewer } from '@huaqiu/ecad-renderer'
import type { EcadDocumentView } from '../../../dsh-hardware-ui/src/client/document/EcadBody'
import { useEcadThemeMode } from '../../../dsh-hardware-ui/src/client/theme-mode'

/** Standalone files use the same complete viewer as project and review pages. */
export function StandaloneEcadBody({ kind, data, filePath }: EcadDocumentView) {
  const theme = useEcadThemeMode()
  return <EcadViewer kind={kind} data={data} filePath={filePath} theme={theme} />
}
