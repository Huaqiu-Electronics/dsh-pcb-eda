/** KiCad project checks and compact results for the shared HQ module downloader. */
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { SavedSchematic } from './download-core/save.ts'
import { realpath } from 'node:fs/promises'

/** HQ Edge project service consumed by the KiCad adapter. */
export interface HqEdge {
  context?: { getTargetHost(): string }
  project: {
    getCurrent(): { projectId: string } | undefined
    onChanged(listener: (project: { projectId: string } | undefined) => void): () => void
  }
}

function samePath(left: string, right: string): boolean {
  return process.platform === 'win32'
    ? left.toLowerCase() === right.toLowerCase()
    : left === right
}

async function requireCurrentProject(hqEdge: HqEdge, exec: ToolRunContext): Promise<string> {
  if (hqEdge.context?.getTargetHost() !== 'kicad') {
    throw new Error('This download tool is available only in KiCad')
  }
  const projectId = hqEdge.project?.getCurrent()?.projectId
  const sessionDir = exec.agent?.session?.header?.cwd
  if (typeof projectId !== 'string' || typeof sessionDir !== 'string') {
    throw new Error('Open a KiCad project and start a DSH conversation in that project')
  }
  const [projectPath, workspacePath] = await Promise.all([realpath(projectId), realpath(sessionDir)])
  if (!samePath(projectPath, workspacePath)) {
    throw new Error('The conversation workspace is not the active KiCad project')
  }
  return projectId
}

/** Adapt the shared downloader to the active KiCad project.
 * @param tool - shared download definition.
 * @param hqEdge - installed project service.
 * @returns a compact project-scoped tool definition.
 */
export function adaptTool(tool: ToolDefinition, hqEdge: HqEdge | (() => HqEdge | undefined)): ToolDefinition {
  return {
    ...tool,
    description: 'Save reference files in the active HQ Edge KiCad workspace. Leaves the design unchanged. Connectivity and BOM are unverified.',
    parameters: {
      ...tool.parameters,
      properties: {
        moduleId: { type: 'string', description: 'ID from module search.' },
        targetDir: { type: 'string', description: 'Existing project subdirectory.' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          moduleId: { type: 'string' },
          moduleName: { type: 'string' },
          schematicPath: { type: 'string' },
          sourceProjectPath: { oneOf: [{ type: 'string' }, { type: 'null' }] },
          schematicStatus: { type: 'string', enum: ['created', 'existing'] },
          sourceProjectStatus: { type: 'string', enum: ['created', 'existing', 'absent'] },
          footprints:{type:'array',items:{type:'object',properties:{archiveEntry:{type:'string'},footprintPath:{type:'string'},footprintName:{type:'string'},sha256:{type:'string'}},required:['archiveEntry','footprintPath','footprintName','sha256']}},
        },
        required: ['moduleId', 'moduleName', 'schematicPath', 'sourceProjectPath', 'schematicStatus', 'sourceProjectStatus', 'footprints'],
      },
      render(_args, value) {
        const { footprints, ...files } = value as unknown as { footprints: SavedSchematic['footprints'] }
        const assets = footprints.map(({ footprintName, footprintPath }) => ({ footprintName, footprintPath }))
        return [{ type: 'text', text: JSON.stringify({ ...files, footprints: assets }) }]
      },
    },
    async execute(args, exec) {
      const host = typeof hqEdge === 'function' ? hqEdge() : hqEdge
      if (!host) throw new Error('Open KiCad with HQ Edge before downloading a schematic module')
      const projectId = await requireCurrentProject(host, exec)
      const changed = new AbortController()
      const unsubscribe = host.project.onChanged((project) => {
        if (project?.projectId !== projectId) {
          changed.abort(new Error('Active KiCad project changed during download'))
        }
      })
      try {
        const combined = {...exec, signal: AbortSignal.any([exec.signal, changed.signal])}
        const result = await tool.execute(args, combined) as SavedSchematic
        return {
          moduleId: result.moduleId,
          moduleName: result.moduleName,
          schematicPath: result.schematicPath,
          sourceProjectPath: result.originalProjectPath,
          schematicStatus: result.status,
          sourceProjectStatus: result.originalProjectStatus,
          footprints: result.footprints,
        }
      } finally {
        unsubscribe()
      }
    },
    presentCall: args => ({ card: 'generic', title: 'Download schematic for KiCad project', kind: 'edit', rawInput: args }),
  }
}
