/** KiCad expands a legacy 32-bit PCB timestamp into a UUID in DRC reports. */
export function pcbObjectId(id: string | undefined): string | undefined {
  if (!id) return
  if (/^[0-9a-f]{8}$/i.test(id) && id !== '00000000') return `00000000-0000-0000-0000-0000${id.toLowerCase()}`
  if (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
      && id !== '00000000-0000-0000-0000-000000000000') return id.toLowerCase()
}
