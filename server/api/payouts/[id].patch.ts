import { requireActor } from '../../infrastructure/auth/actor'
import { updatePayout } from '../../modules/finance/payout.service'

export default defineEventHandler(async event => updatePayout(await requireActor(event), getRouterParam(event, 'id')!, await readBody(event)))
