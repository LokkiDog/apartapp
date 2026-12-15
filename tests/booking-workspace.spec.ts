import { describe, expect, it } from 'vitest'
import { bookingCalendarRange, restoreBookingPreferences, shiftCalendarCursor } from '../src/pages/calendar/model/calendar-view'
import { assignMonthWeekLanes } from '../src/pages/calendar/model/calendar-timeline'
import { bookingPeriodMonth, bookingPeriodQuery, bookingPeriodSchema, currentBookingPeriod, staysInBookingPeriod } from '../src/pages/calendar/model/booking-period'

describe('booking list period', () => {
  it('uses the full current calendar month, quarter and year', () => {
    expect(currentBookingPeriod('2026-12-15', 1)).toEqual({ start: '2026-12-01', end: '2026-12-31' })
    expect(currentBookingPeriod('2026-12-15', 3)).toEqual({ start: '2026-10-01', end: '2026-12-31' })
    expect(currentBookingPeriod('2026-12-15', 12)).toEqual({ start: '2026-01-01', end: '2026-12-31' })
    expect(currentBookingPeriod('2027-01-01', 3)).toEqual({ start: '2027-01-01', end: '2027-03-31' })
    expect(currentBookingPeriod('2028-02-10', 1)).toEqual({ start: '2028-02-01', end: '2028-02-29' })
  })

  it('includes later bookings in the current period', () => {
    const bookings = [
      { id: 'future', checkInOn: '2026-12-29', checkOutOn: '2027-01-03' },
      { id: 'next-month', checkInOn: '2027-01-01', checkOutOn: '2027-01-03' }
    ]
    const december = currentBookingPeriod('2026-12-15', 1)
    expect(bookingPeriodQuery(december)).toEqual({ from: '2026-12-01', to: '2027-01-01' })
    expect(staysInBookingPeriod(bookings, december).map(stay => stay.id)).toEqual(['future'])
  })

  it('uses inclusive dates and includes stays that overlap either end of the period', () => {
    const newYear = { id: 'new-year', checkInOn: '2025-12-29', checkOutOn: '2026-01-04' }
    const lastDay = { id: 'last-day', checkInOn: '2026-01-31', checkOutOn: '2026-02-05' }
    const checkout = { id: 'checkout', checkInOn: '2025-12-18', checkOutOn: '2026-01-01' }
    const stays = [newYear, lastDay, checkout]
    const january = { start: '2026-01-01', end: '2026-01-31' }
    expect(bookingPeriodQuery(january)).toEqual({ from: '2026-01-01', to: '2026-02-01' })
    expect(staysInBookingPeriod(stays, january).map(stay => stay.id)).toEqual(['last-day', 'new-year'])
    expect(staysInBookingPeriod(stays, { start: '2025-12-31', end: '2025-12-31' })).toContain(newYear)
    expect(bookingPeriodMonth(lastDay.checkOutOn, january.end)).toBe('2026-01')
    expect(bookingPeriodMonth('2026-02-01', '2026-02-28')).toBe('2026-01')
    expect(bookingPeriodSchema.safeParse({ start: january.end, end: january.start }).success).toBe(false)
    expect(bookingPeriodSchema.safeParse({ start: january.end, end: january.end }).success).toBe(true)
  })
})

describe('booking workspace preferences', () => {
  it('defaults to monthly timeline and preserves legacy choices', () => {
    expect(restoreBookingPreferences(null, null, null, null)).toEqual({ layout: 'calendar', grouping: 'dates', calendarLayout: 'timeline', period: 'month' })
    expect(restoreBookingPreferences(null, 'apartments', 'week', null)).toMatchObject({ layout: 'list', grouping: 'apartments', period: 'week' })
    expect(restoreBookingPreferences(null, 'calendar', 'month', null).calendarLayout).toBe('grid')
    expect(restoreBookingPreferences(null, 'calendar', 'day', null).calendarLayout).toBe('timeline')
    expect(restoreBookingPreferences(null, null, null, 'week')).toMatchObject({ layout: 'calendar', calendarLayout: 'timeline', period: 'week' })
  })
  it('restores independent subviews and validates saved values', () => {
    expect(restoreBookingPreferences({ layout: 'list', grouping: 'apartments', calendarLayout: 'grid', period: 'week' }, 'dates', null, null)).toEqual({ layout: 'list', grouping: 'apartments', calendarLayout: 'grid', period: 'week' })
    expect(restoreBookingPreferences({ layout: 'list', grouping: 'hotels' }, null, null, null)).toMatchObject({ layout: 'list', grouping: 'hotels' })
    expect(restoreBookingPreferences({ grouping: 'unknown' }, null, null, null).grouping).toBe('dates')
    expect(restoreBookingPreferences({ period: 'invalid' }, null, null, null).period).toBe('month')
  })
})
describe('calendar periods', () => {
  it.each([['2026-02-15', '2026-02-01', '2026-03-01'], ['2028-02-10', '2028-02-01', '2028-03-01'], ['2026-12-31', '2026-12-01', '2027-01-01']])('uses real month boundaries for %s', (cursor, from, to) => {
    expect(bookingCalendarRange('timeline', 'month', cursor)).toEqual({ from, to })
  })
  it('keeps grid monthly independently from timeline zoom', () => {
    expect(bookingCalendarRange('grid', 'day', '2026-10-04')).toEqual(bookingCalendarRange('grid', 'month', '2026-10-04'))
    expect(bookingCalendarRange('timeline', 'day', '2026-10-04')).toEqual({ from: '2026-10-04', to: '2026-10-05' })
  })
  it('does not skip February or drift at year boundaries', () => {
    expect(shiftCalendarCursor('month', '2026-01-31', 1)).toBe('2026-02-01')
    expect(shiftCalendarCursor('month', '2026-03-31', -1)).toBe('2026-02-01')
    expect(shiftCalendarCursor('month', '2026-12-31', 1)).toBe('2027-01-01')
  })
  it('keeps overlapping stays in separate lanes in a monthly apartment row', () => {
    const stays = [{ id: 'a', apartmentId: 'room', checkInOn: '2026-09-29', checkOutOn: '2026-10-05' }, { id: 'b', apartmentId: 'room', checkInOn: '2026-10-03', checkOutOn: '2026-11-02' }]
    const [layout] = assignMonthWeekLanes(stays, [bookingCalendarRange('timeline', 'month', '2026-10-04')], Number.MAX_SAFE_INTEGER)
    expect(layout?.laneCount).toBe(2)
    expect(layout?.segments[0]?.continuesLeft).toBe(true)
    expect(layout?.segments[1]?.continuesRight).toBe(true)
    expect(layout?.hiddenStayCount).toBe(0)
  })
})
