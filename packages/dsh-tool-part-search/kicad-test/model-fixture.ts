import { zipSync, strToU8 } from 'fflate'

export function modelZip(symbol: string, footprint?: string, extra: Record<string, Uint8Array> = {}) {
  const zip = zipSync({ 'a.kicad_sym': strToU8(symbol),
    ...(footprint !== undefined && { 'b.kicad_mod': strToU8(footprint) }), ...extra })
  return new Response(Uint8Array.from(zip))
}
