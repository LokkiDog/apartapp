import { requireActor } from '../../infrastructure/auth/actor'
import { dashboardPreference } from '../../modules/dashboard/preference.service'

export default defineEventHandler(async event => dashboardPreference(await requireActor(event)))
