import type { ChecklistConfiguration, ChecklistTemplateEntry } from '@contracts/crm'

export interface Apartment {
  id: string
  name: string
  building: string
  locationDetails: string
  additionalChecklist: ChecklistTemplateEntry[]
  checklistConfiguration?: ChecklistConfiguration | null
  automaticLinenCollection: boolean
  status: string
  hotel: { id: string; name: string }
  tariffOverride?: { ownerTotalEur: number; cleanerPoolEur: number; laundryEur: number; serviceEur: number } | null
  type?: { id: string; name: string; ownerTotalEur: number; cleanerPoolEur: number; laundryEur: number; serviceEur: number; defaultChecklist?: ChecklistTemplateEntry[] } | null
  managers: Array<{ id: string; name: string }>
}
