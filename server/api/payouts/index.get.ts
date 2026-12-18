import { requireActor } from '../../infrastructure/auth/actor'
import { listPayouts } from '../../modules/finance/payout.service'

export default defineEventHandler(async event => listPayouts(await requireActor(event), getQuery(event)))
