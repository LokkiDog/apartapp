import { requireActor } from '../../infrastructure/auth/actor'
import { deletePayout } from '../../modules/finance/payout.service'

export default defineEventHandler(async event => deletePayout(await requireActor(event), getRouterParam(event, 'id')!))
