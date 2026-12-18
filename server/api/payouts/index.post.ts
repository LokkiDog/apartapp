import { requireActor } from '../../infrastructure/auth/actor'
import { createPayout } from '../../modules/finance/payout.service'

export default defineEventHandler(async event => createPayout(await requireActor(event), await readBody(event)))
