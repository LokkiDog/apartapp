import { parseDate } from '@internationalized/date'
import { z } from 'zod'

export const bookingPeriodSchema = z.object({
  start: z.iso.date(),
  end: z.iso.date()
}).refine(({ start, end }) => start <= end && end < '9999-12-31')

export type BookingPeriod = z.infer<typeof bookingPeriodSchema>

export function currentBookingPeriod(today: string, months: 1 | 3 | 12): BookingPeriod {
  const date = parseDate(today)
  const firstMonth = Math.floor((date.month - 1) / months) * months + 1
  const start = date.set({ month: firstMonth, day: 1 })
  return {
    start: start.toString(),
    end: start.add({ months }).subtract({ days: 1 }).toString()
  }
}

export function bookingPeriodQuery(period: BookingPeriod) {
  return { from: period.start, to: parseDate(period.end).add({ days: 1 }).toString() }
}

export function staysInBookingPeriod<T extends { checkInOn: string; checkOutOn: string }>(stays: readonly T[], period: BookingPeriod) {
  return stays.filter(stay => stay.checkInOn <= period.end && stay.checkOutOn > period.start)
    .sort((left, right) => right.checkOutOn.localeCompare(left.checkOutOn) || right.checkInOn.localeCompare(left.checkInOn))
}

export function bookingPeriodMonth(checkOutOn: string, periodEnd: string) {
  const lastNight = parseDate(checkOutOn).subtract({ days: 1 }).toString()
  return (lastNight < periodEnd ? lastNight : periodEnd).slice(0, 7)
}
