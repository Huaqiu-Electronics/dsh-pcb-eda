import { useEffect, useRef, useState } from 'react'
import { mountModel } from '../../dsh-hardware-ui/src/client/glb'
import { meshFileTypes, parseMeshFile } from '../../dsh-hardware-ui/src/client/mesh-file'
import { MAX_DOCUMENT_BYTES } from '../../dsh-hardware-ui/src/client/document/mount'

export function Mechanical({ file, onFile }: { file?: File; onFile: (file: File) => void }) {
  const host = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState('')
  useEffect(() => {
    if (!file) return
    const controller = new AbortController()
    let preview: ReturnType<typeof mountModel> | undefined
    async function load(modelFile: File) {
      if (modelFile.size > MAX_DOCUMENT_BYTES) throw new Error('请选择不超过 32 MiB 的模型文件。')
      const bytes = await modelFile.arrayBuffer()
      if (controller.signal.aborted) return
      preview = mountModel(parseMeshFile(modelFile.name, bytes), host.current!, { signal: controller.signal })
      setStatus('')
    }
    setStatus('正在读取模型…')
    load(file).catch(error => {
      if (!controller.signal.aborted) setStatus('无法预览模型。' + (error instanceof Error ? error.message : String(error)))
    })
    return () => { controller.abort(); preview?.dispose() }
  }, [file])

  return <>
    <div className="ew-files"><label className="ew-model-picker">选择模型<input type="file" accept={meshFileTypes} onChange={event => {
      const selected = event.target.files?.[0]
      if (selected) onFile(selected)
      event.target.value = ''
    }} /></label>{file && <span className="ew-model-info"><strong>{file.name}</strong>{!status && ' · 拖动旋转，滚轮缩放'}</span>}</div>
    <section className="ew-pane ew-model" aria-label="结构件预览">
      <div className="ew-stage"><div className="ew-surface" ref={host} />
        {(!file || status) && <div className="ew-message" role="status">{status || '选择 STL 或 OBJ 文件，预览外壳或结构件。'}</div>}
      </div>
    </section>
  </>
}
