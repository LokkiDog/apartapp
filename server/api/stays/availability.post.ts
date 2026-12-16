import { requireActor } from '../../infrastructure/auth/actor'
import { searchAvailability } from '../../modules/stay/availability.service'

export default defineEventHandler(async event => searchAvailability(await requireActor(event), await readBody(event)))
