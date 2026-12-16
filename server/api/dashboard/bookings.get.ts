import { dashboardBookingsQuery } from '@contracts/dashboard-bookings'
import { requireActor } from '../../infrastructure/auth/actor'
import { dashboardBookings } from '../../modules/dashboard/bookings.service'

export default defineEventHandler(async event => dashboardBookings(
  await requireActor(event), await getValidatedQuery(event, dashboardBookingsQuery.parse)
))
