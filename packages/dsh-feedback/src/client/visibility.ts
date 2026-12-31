import { keepToolCardVisible } from '@huaqiu/dsh-tool-uncollapse'

/** Reveal only groups containing feedback, through Harness's disclosure state. */
export function keepFeedbackCardsVisible(): () => void {
  const stopLegacy = keepToolCardVisible('[data-hq-feedback-card]')
  let disposed = false, scheduled = false
  const reveal = () => {
    scheduled = false
    if (disposed) return
    // Current Harness groups have two independent disclosures: the completed
    // turn and its step body. Removing hidden alone leaves their state closed.
    const groups = document.querySelectorAll<HTMLElement>('[data-step-process], [data-step-process-body]')
    for (const group of groups) {
      if (!group.querySelector('[data-hq-feedback-card]')) continue
      if (group.hasAttribute('hidden') || group.dataset.chatMotion === 'collapse') {
        group.dispatchEvent(new Event('beforematch'))
      }
    }
  }
  const observer = new MutationObserver(() => {
    if (disposed || scheduled) return
    scheduled = true
    requestAnimationFrame(reveal)
  })
  observer.observe(document.documentElement, {
    subtree: true, childList: true, attributes: true,
    attributeFilter: ['hidden', 'data-chat-motion'],
  })
  // Wait until Harness has installed the group's beforematch listeners.
  scheduled = true
  requestAnimationFrame(reveal)
  return () => { disposed = true; observer.disconnect(); stopLegacy() }
}
