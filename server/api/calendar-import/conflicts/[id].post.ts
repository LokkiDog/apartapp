import { requireActor } from '../../../infrastructure/auth/actor'
import { resolveIcalConflict } from '../../../modules/calendar-import/ical.service'
import { resolveIcalDateConflict } from '../../../modules/calendar-import/ical-date-conflicts'

export default defineEventHandler(async event => {
  const actor = await requireActor(event)
  const id = getRouterParam(event, 'id')!
  const input = await readBody(event)
  if (input?.decision === 'keep_local_dates' || input?.decision === 'accept_booking_dates') {
    return resolveIcalDateConflict(actor, id, input)
  }
  return resolveIcalConflict(actor, id, input)
})
