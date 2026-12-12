import { expect, it, vi } from 'vitest'
import type { Actor } from '../server/infrastructure/auth/actor'
import { listIcalConflicts } from '../server/modules/calendar-import/ical.service'

const { findConflicts } = vi.hoisted(() => ({ findConflicts: vi.fn() }))

vi.mock('../server/infrastructure/database/client', () => ({
  db: {
    query: {
      icalConflicts: { findMany: findConflicts },
      cleanings: { findFirst: async () => undefined }
    }
  }
}))

it('returns hotel names for current conflicts and hides obsolete conflicts', async () => {
  const actor: Actor = {
    id: 'admin', organizationId: 'organization', roles: ['administrator'],
    name: 'Administrator', email: 'admin@example.com', locale: 'ru'
  }
  const importedStay = {
    id: 'imported', apartmentId: 'apartment', state: 'active', checkInOn: '2027-12-10', checkOutOn: '2027-12-20',
    icalFeed: { enabled: true }
  }
  const existingStay = { id: 'manual', apartmentId: 'apartment', state: 'active', checkInOn: '2027-12-15', checkOutOn: '2027-12-25' }
  const conflict = {
    id: 'current', status: 'open', apartmentId: 'apartment',
    apartment: { name: '26', hotel: { name: 'Aspen' }, managerAssignments: [] },
    importedStay, existingStay
  }
  findConflicts.mockResolvedValue([
    conflict,
    { ...conflict, id: 'disconnected', importedStay: { ...importedStay, icalFeed: { enabled: false } } },
    { ...conflict, id: 'missing-feed', importedStay: { ...importedStay, icalFeed: null } },
    { ...conflict, id: 'canceled', existingStay: { ...existingStay, state: 'canceled' } },
    { ...conflict, id: 'moved', existingStay: { ...existingStay, apartmentId: 'another-apartment' } },
    { ...conflict, id: 'adjacent', existingStay: { ...existingStay, checkInOn: '2027-12-20' } }
  ])

  expect(await listIcalConflicts(actor)).toEqual([
    expect.objectContaining({ id: 'current', apartmentName: '26', hotelName: 'Aspen' })
  ])
})
