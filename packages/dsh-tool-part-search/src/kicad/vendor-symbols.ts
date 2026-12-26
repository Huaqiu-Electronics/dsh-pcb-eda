import {applyEdits,children,parse,quote,required,value,type TextEdit} from '@huaqiu/kicad-plugin-utils'

function renameHead(raw: string, oldName: string, newName: string): string {
  const start = raw.indexOf(quote(oldName), '(symbol'.length)
  if (!raw.startsWith('(symbol') || start < 0 || start > 32) {
    throw new Error(`cannot rename cached symbol ${oldName}`)
  }
  return raw.slice(0, start) + quote(newName) + raw.slice(start + quote(oldName).length)
}

/** Align uniquely identified vendor cache names without changing symbol pins or graphics.
 * @param source Schematic text whose numbered vendor caches may differ from instance IDs.
 * @returns Text with consistent IDs; throws for absent, ambiguous, or incompatible definitions.
 */
export function alignVendorSymbolIds(source: string): string {
  const root = parse(source)
  const cached = required(root, 'lib_symbols')
  const cacheMap = new Map(children(cached, 'symbol').map(form => [value(form), form]))
  const edits: TextEdit[] = []
  const renamedCache = new Map<string, string>()
  for (const symbol of children(root, 'symbol')) {
    const id = required(symbol, 'lib_id')
    const used = value(id)
    if (cacheMap.has(used)) continue
    const split = used.indexOf(':')
    if (split < 1 || split === used.length - 1) throw new Error(`symbol instance has no library nickname: ${used}`)
    const nickname = used.slice(0, split)
    const short = used.slice(split + 1)
    const libName = children(symbol, 'lib_name')[0]
    const hinted = libName === undefined ? undefined : value(libName)
    const matches = [...cacheMap.keys()].filter(candidate => {
      const candidateShort = candidate.slice(candidate.indexOf(':') + 1)
      return /^_[1-9][0-9]*$/u.test(candidateShort.slice(short.length))
        && candidateShort.startsWith(short)
        && (candidate.startsWith(`${nickname}:`) || (candidate === candidateShort && hinted === candidate))
    })
    if (matches.length !== 1) {
      throw new Error(`symbol cache lacks used lib_id: ${used}; matching suffixed definitions: ${JSON.stringify(matches)}`)
    }
    const matched = matches[0]!
    const definition = cacheMap.get(matched)!
    const qualified = matched.includes(':') ? matched : `${nickname}:${matched}`
    if (matched !== qualified && cacheMap.has(qualified)) {
      throw new Error(`symbol cache has conflicting definitions for ${qualified}`)
    }
    const innerNames = children(definition, 'symbol').map(form => value(form))
    const innerMatches = (outerId: string): boolean => {
      const short = outerId.slice(outerId.indexOf(':') + 1)
      return innerNames.length > 0 && innerNames.every(name =>
        name.startsWith(`${short}_`) && /^_[0-9]+_[0-9]+$/u.test(name.slice(short.length)))
    }
    if (innerMatches(qualified)) {
      edits.push({ start: id.start, end: id.end, text: `(lib_id ${quote(qualified)})` })
      const previous = renamedCache.get(matched)
      if (previous !== undefined && previous !== qualified) {
        throw new Error(`symbol cache ${matched} is claimed by ${previous} and ${qualified}`)
      }
      if (matched !== qualified && !renamedCache.has(matched)) {
        const raw = source.slice(definition.start, definition.end)
        edits.push({ start: definition.start, end: definition.end, text: renameHead(raw, matched, qualified) })
        renamedCache.set(matched, qualified)
      }
    } else if (innerMatches(used) && !children(root, 'symbol').some(instance =>
      value(required(instance, 'lib_id')) === qualified)) {
      const previous = renamedCache.get(matched)
      if (previous !== undefined && previous !== used) {
        throw new Error(`symbol cache ${matched} is claimed by ${previous} and ${used}`)
      }
      if (!renamedCache.has(matched)) {
        const raw = source.slice(definition.start, definition.end)
        edits.push({ start: definition.start, end: definition.end, text: renameHead(raw, matched, used) })
        renamedCache.set(matched, used)
      }
    } else {
      throw new Error(`symbol cache ${matched} has internal names incompatible with ${used}; inspect the source symbol definition`)
    }
  }
  return edits.length === 0 ? source : applyEdits(source, edits)
}

