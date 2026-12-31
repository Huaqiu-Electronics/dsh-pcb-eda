import { useId, useRef, useState, type ReactElement } from 'react'

const EMAIL_DOMAINS = ['qq.com', '163.com', '126.com', 'foxmail.com', 'gmail.com', 'aliyun.com', '139.com', '189.cn', 'sina.com', 'sina.cn']

export function EmailInput({ label, placeholder, invalid, value, onChange }: {
  label: string; placeholder: string; invalid: boolean; value: string; onChange(value: string): void
}): ReactElement {
  const id = useId(), input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false), [activeDomain, setActiveDomain] = useState<string>()
  const parts = value.trim().split('@')
  const prefix = parts[0] ?? '', domain = (parts[1] ?? '').toLowerCase()
  const domains = prefix && parts.length <= 2 && !/\s/.test(value.trim())
    ? EMAIL_DOMAINS.filter(candidate => candidate.startsWith(domain) && candidate !== domain) : []
  const visible = open && domains.length > 0
  const active = visible && activeDomain && domains.includes(activeDomain) ? activeDomain : undefined
  const select = (candidate: string) => {
    onChange(`${prefix}@${candidate}`)
    setOpen(false); setActiveDomain(undefined)
  }
  return <div className="hqfb-email-field">
    <label htmlFor={id}>{label}</label>
    <input ref={input} id={id} name="email" type="email" role="combobox" placeholder={placeholder}
      aria-invalid={invalid} autoComplete="off" aria-autocomplete="list" aria-expanded={visible}
      aria-controls={visible ? `${id}-list` : undefined} aria-activedescendant={active ? `${id}-${active}` : undefined}
      value={value} onFocus={() => setOpen(true)} onBlur={() => { setOpen(false); setActiveDomain(undefined) }}
      onChange={event => { onChange(event.target.value); setOpen(true); setActiveDomain(undefined) }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Escape' && visible) { event.preventDefault(); event.stopPropagation(); setOpen(false); return }
        if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && domains.length) {
          event.preventDefault(); setOpen(true)
          const index = active ? domains.indexOf(active) : -1
          const next = event.key === 'ArrowDown' ? (index + 1) % domains.length : (index < 0 ? domains.length - 1 : (index + domains.length - 1) % domains.length)
          const candidate = domains[next]!
          setActiveDomain(candidate)
          input.current?.ownerDocument.getElementById(`${id}-${candidate}`)?.scrollIntoView?.({ block: 'nearest' })
        } else if (event.key === 'Enter' && active) { event.preventDefault(); select(active) }
      }} />
    {visible && <div id={`${id}-list`} role="listbox" aria-label={label} className="hqfb-email-suggestions">
      {domains.map(candidate => <div key={candidate} id={`${id}-${candidate}`} role="option" aria-selected={active === candidate}
        onMouseDown={event => event.preventDefault()} onClick={() => select(candidate)}>{prefix}@{candidate}</div>)}
    </div>}
  </div>
}
