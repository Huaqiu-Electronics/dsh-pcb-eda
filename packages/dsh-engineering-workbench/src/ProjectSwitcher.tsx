/**
 * The project field in the Workbench header.
 *
 * A workspace can hold many projects, so the header is a line edit that filters
 * them as you type and a completion list under it, plus one button whose label
 * follows what a click would do: `Open` while the field holds something to open,
 * `Refresh` when it is just showing the current project. The arrow between them
 * opens the whole list in a Spotlight-style dialog, which is the only way to see
 * projects the current filter hides.
 *
 * Picking is always a call into the Host: this component never decides which
 * project is current (§4, §7).
 */
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { HardwareProjectInfo } from '../../dsh-hardware-ui/src/client/model'
import { t } from './i18n'
import { useLocale } from './use-locale'

/** What a person types and reads: the name first, the path to disambiguate. */
export function projectLabel(project: HardwareProjectInfo): string {
  return `${project.name} · ${project.path}`
}

/** Filter by name or path; an empty query keeps every project. */
export function projectMatches(projects: readonly HardwareProjectInfo[], query: string): HardwareProjectInfo[] {
  const term = query.trim().toLowerCase()
  return term === '' ? [...projects] : projects.filter(project => `${project.name} ${project.path}`.toLowerCase().includes(term))
}

interface FieldProps {
  readonly projects: readonly HardwareProjectInfo[]
  /** Placeholder: the project the panel is on, so the field never looks empty. */
  readonly current: string
  readonly busy: boolean
  readonly onPick: (path: string) => void
  readonly onRefresh: () => void
}

export function ProjectField({ projects, current, busy, onPick, onRefresh }: FieldProps) {
  useLocale()
  const [query, setQuery] = useState('')
  const [typing, setTyping] = useState(false)
  const [cursor, setCursor] = useState(0)
  const [spotlight, setSpotlight] = useState(false)
  const listId = useId()
  const input = useRef<HTMLInputElement>(null)

  const matches = projectMatches(projects, query)
  const opening = query.trim() !== ''
  const listed = typing && opening && matches.length > 0
  // The list narrows as the query does, so the highlight follows it instead of
  // pointing past the end.
  const highlighted = matches[Math.min(cursor, matches.length - 1)]

  const pick = (project: HardwareProjectInfo | undefined) => {
    if (project === undefined) return
    setQuery('')
    setTyping(false)
    setCursor(0)
    onPick(project.path)
  }

  return <span className="ew-project">
    <span className="ew-project-field">
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-label={t('workbench.currentProject')}
        aria-expanded={listed}
        aria-controls={listed ? listId : undefined}
        aria-autocomplete="list"
        autoComplete="off"
        spellCheck={false}
        placeholder={current}
        value={query}
        disabled={busy}
        onFocus={() => setTyping(true)}
        onBlur={() => setTyping(false)}
        onChange={event => {
          setQuery(event.target.value)
          setTyping(true)
          setCursor(0)
        }}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (matches.length === 0) return
            event.preventDefault()
            const step = event.key === 'ArrowDown' ? 1 : -1
            setCursor(index => (index + step + matches.length) % matches.length)
            return
          }
          if (event.key === 'Enter') {
            event.preventDefault()
            if (opening) pick(highlighted)
            return
          }
          if (event.key === 'Escape') {
            // Escape steps back out of the filter before anything else happens.
            setQuery('')
            setTyping(false)
          }
        }}
      />
      <button type="button" className="ew-project-more" aria-label={t('workbench.showAllProjects')}
        aria-haspopup="dialog" disabled={busy} onClick={() => { setTyping(false); setSpotlight(true) }}>▾</button>
      {listed && <ul className="ew-project-menu" id={listId} role="listbox" aria-label={t('workbench.matchingProjects')}>
        {matches.map(project => <li
          key={project.path}
          role="option"
          aria-selected={project === highlighted}
          title={project.path}
          // `mouseDown` decides before the input's blur closes the list.
          onMouseDown={event => {
            event.preventDefault()
            pick(project)
          }}
        >
          <strong>{project.name}</strong>
          <span>{project.path}</span>
        </li>)}
      </ul>}
    </span>
    <button type="button" disabled={busy || (opening && highlighted === undefined)}
      onClick={() => { if (opening) pick(highlighted); else onRefresh() }}>
      {opening ? t('workbench.openProject') : t('orders.refresh')}
    </button>
    {spotlight && <ProjectSpotlight projects={projects} current={current}
      close={() => setSpotlight(false)} pick={path => { setSpotlight(false); setQuery(''); onPick(path) }}/>}
  </span>
}

function ProjectSpotlight({ projects, current, pick, close }: {
  readonly projects: readonly HardwareProjectInfo[]
  readonly current: string
  readonly pick: (path: string) => void
  readonly close: () => void
}) {
  useLocale()
  const ref = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const id = useId()
  const matches = projectMatches(projects, query)
  const highlighted = matches[Math.min(cursor, matches.length - 1)]

  useEffect(() => {
    const dialog = ref.current!
    if (typeof dialog.showModal === 'function') dialog.showModal()
    else dialog.setAttribute('open', '')
    dialog.querySelector<HTMLInputElement>('input')?.focus()
    return () => { if (typeof dialog.close === 'function') dialog.close() }
  }, [])

  // Portalled: the workbench panel establishes containment, which would anchor
  // the modal inside the panel box instead of the window it is meant to cover.
  return createPortal(<dialog ref={ref} className="ew-spotlight" aria-labelledby={id} onCancel={event => {
    event.preventDefault()
    close()
  }} onClick={event => {
    // Everything the dialog draws is inside it; a click that lands on the dialog
    // element itself came from the backdrop, which is how Spotlight dismisses.
    if (event.target === event.currentTarget) close()
  }}>
    <h3 id={id} className="ew-spotlight-title">{t('workbench.allProjects')}</h3>
    <input type="text" className="ew-spotlight-input" autoComplete="off" spellCheck={false}
      aria-label={t('workbench.searchProjects')} placeholder={current} value={query}
      onChange={event => { setQuery(event.target.value); setCursor(0) }}
      onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          if (matches.length === 0) return
          event.preventDefault()
          const step = event.key === 'ArrowDown' ? 1 : -1
          setCursor(index => (index + step + matches.length) % matches.length)
          return
        }
        if (event.key === 'Enter') {
          event.preventDefault()
          if (highlighted !== undefined) pick(highlighted.path)
        }
      }}/>
    <ul className="ew-spotlight-list" role="listbox" aria-label={t('workbench.allProjects')}>
      {matches.map(project => <li key={project.path} role="option" aria-selected={project === highlighted}
        title={project.path} onMouseEnter={() => setCursor(matches.indexOf(project))}
        onClick={() => pick(project.path)}>
        <strong>{project.name}</strong>
        <span>{project.path}</span>
      </li>)}
    </ul>
    {matches.length === 0 && <div className="ew-spotlight-empty" role="status">
      {projects.length === 0 ? t('workbench.noKicadProjectIsAvailable') : t('workbench.noProjectMatches')}
    </div>}
  </dialog>, document.body)
}
