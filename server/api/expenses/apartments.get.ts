import { requireActor } from '../../infrastructure/auth/actor'
import { listExpenseApartments } from '../../modules/finance/finance.service'

export default defineEventHandler(async event => listExpenseApartments(await requireActor(event)))
