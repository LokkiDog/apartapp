import { describe, expect, it } from 'vitest'
import { availabilitySchema, type AvailabilityResult } from '../shared/contracts/availability'
import { freeWindows } from '../server/modules/stay/availability'
import { bookingForWindow, orderedWindows } from '../src/pages/calendar/model/availability'
import { restoreBookingPreferences } from '../src/pages/calendar/model/calendar-view'

const today = '2027-03-01'
const query = availabilitySchema.parse({ from: '2027-03-25', to: '2027-04-01', adultCount: 2, childCount: 1, mode: 'flexible' })
const stay = (checkInOn: string, checkOutOn: string) => ({ checkInOn, checkOutOn })
const busy = [stay('2027-03-29', '2027-03-31'), stay('2027-03-26', '2027-03-28'), stay('2027-03-26', '2027-03-27')]

describe('apartment availability', () => {
  it('defaults to assigned apartments and respects an explicit wider search', () => {
    expect(query.onlyMine).toBe(true)
    expect(availabilitySchema.parse({ ...query, onlyMine: false }).onlyMine).toBe(false)
  })
  it('merges overlaps, counts calendar nights across DST and keeps one-night gaps on both edges', () => {
    expect(freeWindows(query, busy, today)).toEqual([
      { from: query.from, to: '2027-03-26', nights: 1 },
      { from: '2027-03-28', to: '2027-03-29', nights: 1 },
      { from: '2027-03-31', to: query.to, nights: 1 }
    ])
    expect(freeWindows({ ...query, nights: 2 }, busy, today)).toEqual([])
    expect(freeWindows(query, [stay(today, '2027-04-05')], today)).toEqual([])
  })
  it('allows same-day changeovers but requires the entire exact period', () => {
    const exact = { ...query, mode: 'exact' as const }
    expect(freeWindows(exact, [stay(today, query.from), stay(query.to, '2027-04-04')], today)).toEqual([
      { from: query.from, to: query.to, nights: 7 }
    ])
    expect(freeWindows(exact, busy, today)).toEqual([])
  })
  it('preserves duration and picks the closest alternative in each gap without offering past arrivals', () => {
    const exact = { ...query, mode: 'exact' as const, to: '2027-03-27', shift: 3 as const }
    const block = [stay('2027-03-25', '2027-03-26')]
    const options = freeWindows(exact, block, today)
    expect(options.map(w => w.from)).toEqual(['2027-03-23', '2027-03-26'])
    expect(options.map(w => w.nights)).toEqual([2, 2])
    expect(freeWindows(exact, block, query.from)).toEqual(options.slice(1))
  })
  it('rejects empty periods, invalid counts, unknown amenities and incompatible search modes', () => {
    for (const patch of [{ to: query.from }, { adultCount: 0 }, { nights: 8 }, { shift: 3 }, { amenities: ['unknown'] }]) {
      expect(availabilitySchema.safeParse({ ...query, ...patch }).success).toBe(false)
    }
  })
  it('sorts and groups windows and prefills only requested nights with the original guest counts', () => {
    const apartment: AvailabilityResult = { id: 'a', name: 'A', hotel: 'Zulu', rooms: 2, capacity: 4, type: 'Suite', amenities: [], url: null,
      windows: freeWindows(query, [stay('2027-03-27', '2027-03-29')], today) }
    const rooms = [apartment, { ...apartment, hotel: 'Alpha', id: 'b', windows: freeWindows(query, [stay(today, '2027-03-26')], today) }]
    const sorted = orderedWindows(rooms, 'arrival', 'en', false)
    expect(sorted.map(r => r.apartment.id)).toEqual(['a', 'b', 'a'])
    expect(orderedWindows(rooms, 'arrival', 'en', true).map(r => r.apartment.id)).toEqual(['a', 'a', 'b'])
    expect(orderedWindows(rooms, 'duration', 'en', false)[0]?.window.nights).toBe(6)
    expect(orderedWindows(rooms, 'hotel', 'en', false)[0]?.apartment.hotel).toBe('Alpha')
    expect(bookingForWindow(sorted[0]!, { ...query, nights: 1 })).toMatchObject({
      apartmentId: 'a', checkInOn: query.from, checkOutOn: '2027-03-26', adultCount: 2, childCount: 1
    })
    expect(bookingForWindow(sorted[0]!, query).checkOutOn).toBe('2027-03-27')
  })

  it('opens the list for a saved standalone availability tab and retains its grouping', () => {
    expect(restoreBookingPreferences({ layout: 'availability', grouping: 'hotels' }, null, null, null))
      .toMatchObject({ layout: 'list', grouping: 'hotels' })
  })
})
