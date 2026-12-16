import { nightCount, offsetDate, type AvailabilityQuery, type FreeWindow } from '../../../shared/contracts/availability'

type StayDates = { checkInOn: string; checkOutOn: string }

export function searchRange(q: AvailabilityQuery, today: string) {
  const start = offsetDate(q.from, -q.shift)
  return { from: start < today ? today : start, to: offsetDate(q.to, q.shift) }
}

export function freeWindows(q: AvailabilityQuery, stays: StayDates[], today: string): FreeWindow[] {
  const range = searchRange(q, today)
  const windows: FreeWindow[] = []
  const minimum = q.mode === 'exact' ? nightCount(q.from, q.to) : q.nights ?? 1
  function append(from: string, to: string) {
    if (nightCount(from, to) < minimum) return
    if (q.mode === 'exact') {
      // Offer the nearest possible arrival in each continuous gap.
      const last = offsetDate(to, -minimum)
      const start = q.from < from ? from : q.from > last ? last : q.from
      windows.push({ from: start, to: offsetDate(start, minimum), nights: minimum })
    } else windows.push({ from, to, nights: nightCount(from, to) })
  }
  let cursor = range.from
  for (const stay of [...stays].sort((a, b) => a.checkInOn.localeCompare(b.checkInOn))) {
    if (stay.checkInOn >= range.to) break
    if (stay.checkInOn > cursor) append(cursor, stay.checkInOn)
    if (stay.checkOutOn > cursor) cursor = stay.checkOutOn
  }
  append(cursor, range.to)
  return windows
}
