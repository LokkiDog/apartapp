import { parseDate } from '@internationalized/date'

export function currentCalendarPeriod(today: string, months: 1 | 3 | 12) {
  const date = parseDate(today)
  const firstMonth = Math.floor((date.month - 1) / months) * months + 1
  const start = date.set({ month: firstMonth, day: 1 })
  return {
    start: start.toString(),
    end: start.add({ months }).subtract({ days: 1 }).toString()
  }
}
