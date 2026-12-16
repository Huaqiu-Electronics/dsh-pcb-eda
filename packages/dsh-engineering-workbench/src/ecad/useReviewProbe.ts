import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  createCrossProbeMediator,
  type CrossProbeMediator,
  type CrossProbeProject,
  type CrossProbeSheet,
} from '@huaqiu/ecad-renderer'
import type { ProjectModel } from './adapters/project-model'
import { buildHierarchy, walkSheets, type HierarchyNode } from './hierarchy'

function projectForProbe(
  model: ProjectModel,
  hierarchy: readonly HierarchyNode[],
  schematicPath: string,
): CrossProbeProject | undefined {
  const rootUuid = hierarchy[0]?.document?.uuid
  const selected = model.schematics.get(schematicPath)
  if (!rootUuid || !selected) {
    return
  }

  const sheets: CrossProbeSheet[] = []
  let complete = model.failures.length === 0
  for (const node of walkSheets(hierarchy)) {
    if (!node.document || node.missing) {
      complete = false
      continue
    }
    sheets.push({ sheetPath: node.sheetPath, document: node.document })
  }
  if (sheets.some(sheet => sheet.document === selected)) {
    return { rootUuid, sheets, complete }
  }
}

export function useReviewProbe(
  model: ProjectModel | undefined,
  review: boolean,
  schematicPath: string,
  boardPath: string,
) {
  const drawings = useRef<HTMLDivElement>(null)
  const hierarchy = useMemo(() => model ? buildHierarchy(model) : [], [model])
  const project = useMemo(() => {
    if (review && model?.pcbs.has(boardPath)) {
      return projectForProbe(model, hierarchy, schematicPath)
    }
  }, [review, model, hierarchy, schematicPath, boardPath])

  const [pair, setPair] = useState<{ project: CrossProbeProject; probe: CrossProbeMediator }>()
  useLayoutEffect(() => {
    if (!project) {
      setPair(undefined)
      return
    }

    const probe = createCrossProbeMediator(project)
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
