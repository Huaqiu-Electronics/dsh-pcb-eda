import { BoardParser, type boardProto } from 'kicad-sexpr-parser'
import { parse, value } from './sexpr.ts'

export function summarizeFootprint(text: string) {
  if (parse(text).head !== 'footprint') throw new Error('Unsupported footprint format: expected (footprint ...)')
  const board = new BoardParser().parse(`(kicad_pcb (version 20240108) (generator dsh-tool-kicad-library) ${text})`)
  const footprint: boardProto.I_Footprint | undefined = board.footprints[0]
  if (!footprint) throw new Error('Huaqiu footprint file: no KiCad footprint found')
  const pads = footprint.pads.map(pad => ({ number: pad.number, type: pad.type }))
  return { status: 'parsed' as const, name: footprint.library_link, padCount: pads.length, pads }
}

export function footprintModel(raw:string){
 const form=parse(raw),name=value(form);
 if(form.head!=='footprint'||!name||/[<>:"/\\|?*\x00-\x1f]/u.test(name)||/[. ]$/u.test(name)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(name))throw new Error('Invalid KiCad footprint or unsafe footprint name');
 const summary=summarizeFootprint(raw);
 if(summary.status!=='parsed'||!summary.padCount)throw new Error('Footprint must have parsed pads');
 return {name,summary,text:raw.endsWith('\n')?raw:`${raw}\n`};
}

