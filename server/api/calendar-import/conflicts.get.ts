import { requireActor } from '../../infrastructure/auth/actor'
import { listIcalConflicts } from '../../modules/calendar-import/ical.service'
import { listIcalDateConflicts } from '../../modules/calendar-import/ical-date-conflicts'

export default defineEventHandler(async event => {
  const actor = await requireActor(event)
  const [overlaps, dateChanges] = await Promise.all([listIcalConflicts(actor), listIcalDateConflicts(actor)])
  return [...dateChanges, ...overlaps.map(conflict => ({ ...conflict, kind: 'overlap' as const }))]
})
