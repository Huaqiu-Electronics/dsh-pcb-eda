import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import portrait from './copperbean.webp'
import type { HuaqiuBrandKey } from './locales'

export function Copperbean({ t }: { t: (key: HuaqiuBrandKey) => string }) {
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const [open, setOpen] = useState(false)
  const [greetings, setGreetings] = useState(0)

  useLayoutEffect(() => {
    if (!open || !trigger.current || !panel.current) return
    const anchor = trigger.current
    const card = panel.current
    function positionCard() {
      const rect = anchor.getBoundingClientRect()
      card.style.left = `${Math.max(4, Math.min(rect.left, window.innerWidth - card.offsetWidth - 6))}px`
      card.style.bottom = `${Math.max(4, window.innerHeight - rect.top + 6)}px`
    }
    positionCard()
    window.addEventListener('resize', positionCard)
    return () => window.removeEventListener('resize', positionCard)
  }, [open])

  useEffect(() => {
    if (!open) return
    panel.current?.querySelector<HTMLButtonElement>('button')?.focus()
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !trigger.current?.contains(event.target)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  return <>
    <button ref={trigger} className="hq-copperbean-trigger" type="button"
      aria-label={t('petName')} title={t('petName')} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => { setGreetings(0); setOpen(!open) }}>
      <img src={portrait} width="29" height="29" alt="" />
    </button>
    {open && createPortal(
      <div ref={panel} className="hq-copperbean-panel" role="dialog" aria-labelledby={titleId}>
        <div className="hq-copperbean-heading"><strong id={titleId}>{t('petName')}</strong>
          <button type="button" aria-label={t('tuckAway')} title={t('tuckAway')}
            onClick={() => { setOpen(false); trigger.current?.focus() }}>×</button>
        </div>
        <button type="button" className="hq-copperbean-portrait" aria-label={t('sayHello')}
          title={t('sayHello')} onClick={() => setGreetings(count => count + 1)}>
          <img key={greetings} data-greeting={greetings > 0} src={portrait} width="104" height="104" alt="" />
        </button>
        <p aria-live="polite">{t(greetings === 0 ? 'petHint' : greetings % 2 ? 'petHello' : 'petReply')}</p>
      </div>, document.body)}
  </>
}
