import { dashboardPreferenceSchema } from '@contracts/dashboard-bookings'
import { requireActor } from '../../infrastructure/auth/actor'
import { saveDashboardPreference } from '../../modules/dashboard/preference.service'

export default defineEventHandler(async event => saveDashboardPreference(
  await requireActor(event), await readValidatedBody(event, dashboardPreferenceSchema.parse)
))
