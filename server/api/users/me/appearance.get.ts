import { requirePrincipal } from '../../../infrastructure/auth/platform'
import { getOwnAppearance } from '../../../modules/auth/profile.service'

export default defineEventHandler(async event => getOwnAppearance(await requirePrincipal(event)))
