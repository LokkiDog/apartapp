import { requirePrincipal } from '../../../infrastructure/auth/platform'
import { updateOwnAppearance } from '../../../modules/auth/profile.service'

export default defineEventHandler(async event => updateOwnAppearance(await requirePrincipal(event), await readBody(event)))
