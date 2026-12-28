import { useEffect, useRef, useState } from 'react'
import { mountEcadDocument, parseEcadSource } from '../../dsh-hardware-ui/src/client/document/mount'
import { loadArtifactSource, messageOf } from '../../dsh-hardware-ui/src/client/transport'
import { useEcadThemeMode } from '../../dsh-hardware-ui/src/client/theme-mode'
import { partsOf, type Part } from './files'
import { t, translateMessage } from './i18n'
import { useLocale } from './use-locale'

export function Drawing({kind,path,session,cwd,onParts}: {
  kind:'pcb'|'schematic'; path:string; session:string; cwd:string; onParts?:(parts:Part[])=>void
}) {
  useLocale()
  const theme = useEcadThemeMode()
  const host = useRef<HTMLDivElement>(null)
  const [message, setMessage] = useState(t('workbench.readingTheDesignFile'))
  useEffect(() => {
    const box = host.current!
    const ctrl = new AbortController()
    let mount: {dispose():void}|undefined
    setMessage(t('workbench.readingTheDesignFile'))
    onParts?.([])
    async function run() {
      const source = await loadArtifactSource(path, {session,cwd,signal:ctrl.signal})
      if (ctrl.signal.aborted) return
      const parsed = parseEcadSource(kind,source.text)
      if ('footprints' in parsed) onParts?.(partsOf(parsed.footprints || []))
      const result = await mountEcadDocument({kind,text:source.text,parsed,container:box,signal:ctrl.signal,theme})
      if (ctrl.signal.aborted) result.dispose()
      else { mount=result; setMessage('') }
    }
    run().catch(e => { if (!ctrl.signal.aborted) setMessage(translateMessage(messageOf(e))) })
    return () => { ctrl.abort(); mount?.dispose() }
  },[kind,path,cwd,session,onParts,theme])
  return <div className="ew-stage"><div className="ew-surface" ref={host}/>{message && <div className="ew-message" role="status">{message}</div>}</div>
}
