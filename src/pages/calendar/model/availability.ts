import { offsetDate, type AvailabilityBooking, type AvailabilityQuery, type AvailabilityResult, type FreeWindow } from '@contracts/availability'

export type SearchRow = { apartment: AvailabilityResult; window: FreeWindow; key: string }
export type SearchOrder = 'arrival' | 'duration' | 'hotel'

export function orderedWindows(results: AvailabilityResult[], order: SearchOrder, locale: string, grouped: boolean) {
  const collator = new Intl.Collator(locale, { numeric: true })
  const rows = results.flatMap(apartment => apartment.windows.map(window => ({
    apartment, window, key: apartment.id + ':' + window.from
  })))
  rows.sort((a, b) => {
    const hotel = collator.compare(a.apartment.hotel, b.apartment.hotel)
    const primary = order === 'hotel' ? hotel : order === 'duration' ? b.window.nights - a.window.nights : 0
    return primary || a.window.from.localeCompare(b.window.from) || hotel || collator.compare(a.apartment.name, b.apartment.name)
  })
  if (!grouped) return rows
  const groups = new Map<string, SearchRow[]>()
  for (const row of rows) {
    const group = groups.get(row.apartment.id) ?? []
    group.push(row)
    groups.set(row.apartment.id, group)
  }
  return [...groups.values()].flat()
}

export function bookingForWindow({ apartment, window }: SearchRow, query: AvailabilityQuery): AvailabilityBooking {
  return {
    apartmentId: apartment.id, window, checkInOn: window.from,
    checkOutOn: query.nights ? offsetDate(window.from, query.nights) : window.to,
    adultCount: query.adultCount, childCount: query.childCount
  }
}
