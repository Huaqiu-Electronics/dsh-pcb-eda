import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as renderer from '@huaqiu/ecad-renderer'
import type { schematicProto } from '@huaqiu/kicad-sexpr-parser'
import type { ProjectModel } from './adapters/project-model'
import { buildHierarchy, type HierarchyNode } from './hierarchy'

interface ProbeSheet {
  readonly sheetPath: string
  readonly document: schematicProto.I_KicadSch
}

export interface ReviewProbe {
  clear(): void
  dispose(): void
}

// Published renderer 0.2.9 has no factory. Keep its existing single-view interactions.
const api: typeof renderer & {
  createCrossProbeMediator?: (project: {
    rootUuid: string
    sheets: ProbeSheet[]
    complete: boolean
  }) => ReviewProbe
} = renderer

function projectForProbe(model: ProjectModel, hierarchy: HierarchyNode[], sheetPath: string) {
  const rootUuid = hierarchy[0]?.document?.uuid
  const selected = model.schematics.get(sheetPath)
  if (!rootUuid || !selected) {
    return
  }

  const sheets: ProbeSheet[] = []
  let complete = model.failures.length === 0
  function visit(node: HierarchyNode) {
    if (!node.document || node.missing) {
      complete = false
      return
    }
    sheets.push({ sheetPath: node.sheetPath, document: node.document })
    for (const child of node.children) {
      visit(child)
    }
  }
  for (const root of hierarchy) {
    visit(root)
  }
  if (sheets.some(sheet => sheet.document === selected)) {
    return { rootUuid, sheets, complete }
  }
}

export function useReviewProbe(model: ProjectModel | undefined, review: boolean, sheetPath: string, boardPath: string) {
  const drawings = useRef<HTMLDivElement>(null)
  const hierarchy = useMemo(() => model ? buildHierarchy(model) : [], [model])
  const project = useMemo(() => {
    if (review && api.createCrossProbeMediator && model?.pcbs.has(boardPath)) {
      return projectForProbe(model, hierarchy, sheetPath)
    }
  }, [review, model, hierarchy, sheetPath, boardPath])

  const [pair, setPair] = useState<{ project: NonNullable<typeof project>; probe: ReviewProbe }>()
  useLayoutEffect(() => {
    if (!project || !api.createCrossProbeMediator) {
      setPair(undefined)
      return
    }

    const probe = api.createCrossProbeMediator(project)
    setPair({ project, probe })
    const tab = drawings.current?.closest('[data-dockkit-content]')?.parentElement
    const observer = new MutationObserver(records => {
      // A quick switch away and back can deliver both mutations together.
      if (tab?.hidden || records.some(record => record.oldValue !== null)) {
        probe.clear()
      }
    })
    if (tab?.hasAttribute('data-dockkit-host')) {
      observer.observe(tab, { attributeFilter: ['hidden'], attributeOldValue: true })
    }
    return () => {
      observer.disconnect()
      probe.dispose()
    }
  }, [project])

  // Do not let a new drawing register on the previous file pair during a switch.
  const crossProbe = pair?.project === project ? pair?.probe : undefined
  return { drawings, hierarchy, crossProbe, pending: !!project && !crossProbe }
}
