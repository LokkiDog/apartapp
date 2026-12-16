import type { BookingApartment, BookingStay, DashboardBookings } from '@contracts/dashboard-bookings'
import { findArrivalPreparation, operationsDate, preparationState, shiftOperationsDate } from './operations-model'

type Stay = Pick<BookingStay, 'id' | 'guestName' | 'checkInOn' | 'checkOutOn'> & {
  apartmentId: string; adultCount: number | null; childCount: number | null
}
type Cleaning = Parameters<typeof findArrivalPreparation>[0][number] & { assignments: unknown[] }
type Input = {
  apartments: BookingApartment[]
  stays: Stay[]
  cleanings: Cleaning[]
  previous: Map<string, string>
  next: Map<string, string>
  conflicts: Array<{ id: string; apartmentId: string }>
  showVika: boolean
}

export function buildBookings(input: Input, now: Date): DashboardBookings {
  const today = operationsDate(now)
  const apartments = new Map(input.apartments.map(a => [a.id, a]))
  const stays: BookingStay[] = []
  const occupiedToday = new Set<string>()
  const next = new Map(input.next)
  for (const row of input.stays) {
    const apartment = apartments.get(row.apartmentId)
    if (!apartment) continue
    const { id, checkInOn, checkOutOn, guestName, adultCount, childCount } = row
    if (checkInOn <= today && checkOutOn > today) occupiedToday.add(apartment.id)
    if (checkInOn > today && checkInOn < (next.get(apartment.id) ?? '9999-12-31')) next.set(apartment.id, checkInOn)
    const previous = input.stays.filter(s => s.apartmentId === apartment.id && s.checkInOn < checkInOn)
      .reduce((date, s) => s.checkOutOn > date ? s.checkOutOn : date, input.previous.get(apartment.id) ?? '')
    const cleaning = checkInOn >= today ? findArrivalPreparation(input.cleanings, row, previous) : undefined
    stays.push({
      id, apartment, checkInOn, checkOutOn, guestName,
      guestCount: adultCount === null || childCount === null ? null : adultCount + childCount,
      turnover: input.stays.some(s => s.apartmentId === apartment.id && s.checkOutOn === checkInOn),
      preparation: preparationState(cleaning)
    })
  }
  const total = apartments.size
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = shiftOperationsDate(today, i)
    const occupied = new Set(stays.filter(s => s.checkInOn <= date && s.checkOutOn > date).map(s => s.apartment.id)).size
    return {
      date, occupied, occupancy: total ? Math.round(100 * occupied / total) : 0,
      arrivals: stays.filter(s => s.checkInOn === date).length,
      departures: stays.filter(s => s.checkOutOn === date).length
    }
  })
  const available = input.apartments.filter(a => !occupiedToday.has(a.id)).map(a => {
    const date = next.get(a.id) ?? null
    return { ...a, next: date, nights: date ? (Date.parse(date) - Date.parse(today)) / 86400000 : null }
  })
  const conflicts = input.conflicts.flatMap(c => {
    const apartment = apartments.get(c.apartmentId)
    return apartment ? [{ id: c.id, apartment }] : []
  })
  return { today, generatedAt: now.toISOString(), total, days, stays, available, conflicts, showVika: input.showVika }
}
