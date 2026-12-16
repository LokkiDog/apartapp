import { describe, expect, it } from 'vitest'
import { dashboardBookingsQuery, dashboardPreferenceSchema } from '../shared/contracts/dashboard-bookings'
import { buildBookings } from '../server/modules/dashboard/bookings-model'

const now = new Date('2026-03-28T22:30:00Z')
const apartment = { id: 'a', name: '101', hotel: 'Hotel' }
const base = {
  apartments: [apartment, { ...apartment, id: 'b' }], cleanings: [], showVika: false,
  previous: new Map(), next: new Map(), conflicts: []
}
const stay = (id: string, checkInOn: string, checkOutOn: string, apartmentId = 'a') => ({
  id, apartmentId, checkInOn, checkOutOn, guestName: '', adultCount: null, childCount: null
})

describe('booking dashboard', () => {
  it('counts occupied apartments once across turnovers and overlapping imports', () => {
    const result = buildBookings({ ...base, stays: [
      stay('leaving', '2026-03-24', '2026-03-29'), stay('arriving', '2026-03-29', '2026-03-31'),
      stay('overlap', '2026-03-29', '2026-03-30'), stay('away', '2026-03-27', '2026-03-29', 'b')
    ] }, now)
    expect(result.days).toHaveLength(7)
    expect(result.days[0]).toEqual({ date: '2026-03-29', occupied: 1, occupancy: 50, arrivals: 2, departures: 2 })
    expect(result.days[2]?.occupied).toBe(0)
    expect(result.stays[1]).toMatchObject({ turnover: true, guestCount: null })
    expect(result.available).toMatchObject([{ id: 'b', next: null, nights: null }])
  })

  it('uses the nearest future arrival across the DST change and beyond this week', () => {
    const result = buildBookings({ ...base, next: new Map([['a', '2026-04-12'], ['b', '2026-04-09']]),
      stays: [stay('later', '2026-04-02', '2026-04-03'), stay('earlier', '2026-03-30', '2026-04-01')]
    }, now)
    expect(result.available).toMatchObject([{ nights: 1 }, { nights: 11 }])
  })

  it('limits stays and conflicts to the selected properties and handles empty filters', () => {
    const result = buildBookings({ ...base, apartments: [], stays: [stay('other', '2026-03-29', '2026-03-31')],
      conflicts: [{ id: 'other', apartmentId: 'a' }] }, now)
    expect(result.conflicts).toEqual([])
    expect(result.stays).toEqual([])
    expect(result.days.every(day => day.occupancy === 0)).toBe(true)
  })

  it('matches preparation only after the last departure', () => {
    const inputs = { ...base, stays: [stay('incoming', '2026-03-30', '2026-04-02')],
      cleanings: [{ apartmentId: 'a', scheduledOn: '2026-03-26', status: 'assigned', assignments: [{}], guestPreparation: null, completedAt: null }] }
    expect(buildBookings(inputs, now).stays[0]?.preparation).toBe('assigned')
    expect(buildBookings({ ...inputs, previous: new Map([['a', '2026-03-27']]) }, now).stays[0]?.preparation).toBe('unknown')
  })

  it('accepts only dashboard choices and typed owner flags', () => {
    expect(dashboardBookingsQuery.parse({ onlyMine: 'false', onlyVika: 'true' })).toEqual({ onlyMine: false, onlyVika: true })
    expect(dashboardPreferenceSchema.safeParse({ view: 'bookings', userId: 'someone' }).success).toBe(false)
    expect(dashboardPreferenceSchema.safeParse({ view: 'other' }).success).toBe(false)
    expect(dashboardPreferenceSchema.parse({ view: 'bookings' })).toEqual({ view: 'bookings' })
  })
})
