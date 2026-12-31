import { useRef, useState, type ReactElement, type ReactNode } from 'react'
import type { ImageAttachment } from '../service.js'
import type { Copy } from './locales.js'

// React escapes text; raw HTML is never interpreted, and URLs are allowlisted.
function imageUrl(href: string, baseUrl: string): string | undefined {
  let value = href
  if (value.startsWith('fider-image:')) {
    const key = value.slice('fider-image:'.length)
    if (!/^[a-zA-Z0-9_/.-]+$/.test(key) || key.includes('..')) return undefined
    value = '/static/images/' + key
  }
  if (!/^https?:\/\//i.test(value) && !value.startsWith('/static/images/')) return undefined
  try {
    const url = new URL(value, baseUrl)
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return undefined
    return url.href
  } catch { return undefined }
}
function inline(text: string, baseUrl: string): ReactNode[] {
  const result: ReactNode[] = []
  const pattern = /(!?\[[^\]]*\]\([^\s)]+\)|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|https?:\/\/[^\s<>()]+)/g
  let start = 0
  for (const match of text.matchAll(pattern)) {
    result.push(text.slice(start, match.index))
    const token = match[0], key = match.index
    if (token.startsWith('**')) result.push(<strong key={key}>{token.slice(2, -2)}</strong>)
    else if (token.startsWith('*')) result.push(<em key={key}>{token.slice(1, -1)}</em>)
    else if (token.startsWith(String.fromCharCode(96))) result.push(<code key={key}>{token.slice(1, -1)}</code>)
    else {
      const link = /^(!?)\[([^\]]*)\]\(([^\s)]+)\)$/.exec(token)
      const href = link?.[3] ?? token, label = link?.[2] ?? token
      const url = imageUrl(href, baseUrl)
      const isImage = url && (link?.[1] === '!' || /\.(?:png|jpe?g|gif|webp|bmp|avif)$/i.test(new URL(url).pathname))
      if (isImage) result.push(<a key={key} href={url} target="_blank" rel="noopener noreferrer"><img src={url} alt={link?.[2] || 'Image'} loading="lazy" referrerPolicy="no-referrer" /></a>)
      else if (/^https?:\/\//i.test(href)) result.push(<a key={key} href={href} target="_blank" rel="noopener noreferrer">{label}</a>)
      else result.push(token)
    }
    start = match.index! + token.length
  }
  result.push(text.slice(start))
  return result
}

export function MarkdownPreview({ text, baseUrl = 'https://feedback.eda.cn' }: { text: string; baseUrl?: string }): ReactElement {
  const lines = text.replace(/\r\n/g, '\n').split('\n'), blocks: ReactNode[] = []
  for (let i = 0; i < lines.length;) {
    const line = lines[i]!, key = i
    if (!line.trim()) { i++; continue }
    if (line.startsWith('```')) {
      const code: string[] = []; i++
      while (i < lines.length && !lines[i]!.startsWith('```')) code.push(lines[i++]!)
      i++; blocks.push(<pre key={key}><code>{code.join('\n')}</code></pre>); continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) { blocks.push(<h4 key={key}>{inline(heading[2]!, baseUrl)}</h4>); i++; continue }
    if (/^\s*([-*+] |\d+\. )/.test(line)) {
      const ordered = /^\s*\d+\. /.test(line), items: ReactNode[] = []
      const marker = ordered ? /^\s*\d+\. / : /^\s*[-*+] /
      while (i < lines.length && marker.test(lines[i]!)) items.push(<li key={i}>{inline(lines[i++]!.replace(marker, ''), baseUrl)}</li>)
      blocks.push(ordered ? <ol key={key}>{items}</ol> : <ul key={key}>{items}</ul>); continue
    }
    if (line.startsWith('> ')) { blocks.push(<blockquote key={key}>{inline(line.slice(2), baseUrl)}</blockquote>); i++; continue }
    blocks.push(<p key={key}>{inline(line, baseUrl)}</p>); i++
  }
  return <div className="hqfb-markdown">{blocks}</div>
}

export function MarkdownEditor({ copy: t, value, onChange, images, onImagesChange, onBusyChange }: {
  copy: Copy; value: string; onChange(value: string): void; images: ImageAttachment[]
  onImagesChange(images: ImageAttachment[]): void; onBusyChange(busy: boolean): void
}): ReactElement {
  const textarea = useRef<HTMLTextAreaElement>(null), file = useRef<HTMLInputElement>(null), processing = useRef(false)
  const [preview, setPreview] = useState(false), [error, setError] = useState('')
  function insert(before: string, after = '') {
    const input = textarea.current
    if (!input) return
    const start = input.selectionStart, end = input.selectionEnd
    onChange(value.slice(0, start) + before + value.slice(start, end) + after + value.slice(end))
    requestAnimationFrame(() => { input.focus(); input.setSelectionRange(start + before.length, end + before.length) })
  }
  async function addFiles(files: File[]) {
    if (processing.current || !files.length) return
    setError('')
    if (files.length + images.length > 3 || files.some(file => !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type) || !file.size || file.size > 5 * 1024 * 1024)) { setError(t.imageHint); return }
    processing.current = true; onBusyChange(true)
    try {
      const added = await Promise.all(files.map(file => new Promise<ImageAttachment>((resolve, reject) => {
        const reader = new FileReader()
        reader.onerror = () => reject(new Error(t.error))
        reader.onload = () => resolve({ fileName: file.name, contentType: file.type, content: String(reader.result).split(',')[1] ?? '' })
        reader.readAsDataURL(file)
      })))
      onImagesChange([...images, ...added])
    } catch (error) { setError(error instanceof Error ? error.message : t.error) }
    finally { processing.current = false; onBusyChange(false) }
  }
  return <div className="hqfb-markdown-editor">
    <div className="hqfb-editor-toolbar" role="toolbar" aria-label="Markdown">
      <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>{t.edit}</button>
      <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>{t.preview}</button>
      {!preview && <>
        <button type="button" aria-label={t.bold} title={t.bold} onClick={() => insert('**', '**')}><strong>B</strong></button>
        <button type="button" aria-label={t.italic} title={t.italic} onClick={() => insert('*', '*')}><em>I</em></button>
        <button type="button" aria-label={t.list} title={t.list} onClick={() => insert('\n- ')}>≡</button>
        <button type="button" aria-label={t.codeBlock} title={t.codeBlock} onClick={() => insert('\n```\n', '\n```\n')}>{'</>'}</button>
      </>}
      <button type="button" onClick={() => file.current?.click()}>{t.images}</button>
      <input ref={file} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden onChange={event => { void addFiles(Array.from(event.target.files ?? [])); event.target.value = '' }} />
    </div>
    {preview ? <div className="hqfb-preview">{value ? <MarkdownPreview text={value} /> : <p className="hqfb-notice">{t.noPreview}</p>}</div> : <textarea ref={textarea} name="description" aria-label={t.description} rows={8} value={value} placeholder={t.placeholder} onChange={event => onChange(event.target.value)} onPaste={event => { const files = Array.from(event.clipboardData.files); if (files.length) { event.preventDefault(); void addFiles(files) } }} onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }} onDrop={event => { if (event.dataTransfer.files.length) { event.preventDefault(); void addFiles(Array.from(event.dataTransfer.files)) } }} />}
    <p className="hqfb-markdown-hint">{t.markdownHint}</p>
    {error && <p className="hqfb-error" role="alert">{error}</p>}
    {images.length > 0 && <div className="hqfb-images">{images.map((image, index) => <figure key={`${index}-${image.fileName}`}><img src={`data:${image.contentType};base64,${image.content}`} alt={image.fileName} /><figcaption><span>{image.fileName}</span><button type="button" onClick={() => onImagesChange(images.filter((_, i) => i !== index))}>{t.remove}</button></figcaption></figure>)}</div>}
  </div>
}
