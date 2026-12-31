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
  observe?:boolean,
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
  const mediator = pair?.project === project ? pair?.probe : undefined
  const [controls,setControls]=useState<Partial<Record<Kind,CanvasControl>>>({})
  const [picked,setPicked]=useState<string>()
  const crossProbe=useMemo(()=>{
    if(!observe || (mediator && !('begin' in mediator)))return mediator
    const bridge=mediator as RendererProbe|undefined
    return {
      clear:()=>bridge?.clear(),
      dispose:()=>bridge?.dispose(),
      begin(drawing:{kind:Kind}){
        const binding=bridge?.begin(drawing)
        let attached:CanvasControl|undefined
        return {
          attach(control:CanvasControl,canvas:HTMLCanvasElement){
            attached=control
            binding?.attach(control,canvas)
            const notify=control.onSelectionApplied
            control.onSelectionApplied=focus=>{
              notify?.(focus)
              const ids=control.selectedComponentIds()
              const item=control.listItems().find(entry=>ids.includes(entry.id))
              setPicked(item?.reference??'')
            }
            setControls(previous=>({...previous,[drawing.kind]:control}))
          },
          detach(){
            binding?.detach()
            setControls(previous=>previous[drawing.kind]===attached?{...previous,[drawing.kind]:undefined}:previous)
          },
        }
      },
    }
  },[mediator,observe])
  return { drawings, hierarchy, crossProbe, controls, picked, pending: !!project && !mediator, synced:!!mediator }
}

// The renderer's canvas calls begin/attach for each drawing. Keep its mediator
// responsible for resolving hierarchical sheet instances and linked footprints.
type Kind='pcb'|'schematic'
interface RendererProbe extends CrossProbeMediator {
  begin(drawing:{kind:Kind}):{attach(control:CanvasControl,canvas:HTMLCanvasElement):void;detach():void}
}
export interface CanvasControl {
  viewer:{viewport:{camera:{zoom:number}};draw():void;zoom_fit_top_item():void}
  listItems():{kind:string;id:string;reference?:string}[]
  selectedComponentIds():string[]
  onSelectionApplied?:(focus:boolean)=>void
  restoreSelection(items:{kind:string;id:string}[]):void
  setClickSelectionKinds(kinds:string[]):void
}

export function focusComponent(control:CanvasControl|undefined,reference:string){
  if(!control || !reference)return
  const items=control.listItems().filter(item=>item.reference===reference && ['pcb-footprint','sch-symbol'].includes(item.kind))
  if(items.length && !items.some(item=>control.selectedComponentIds().includes(item.id)))control.restoreSelection(items)
}
