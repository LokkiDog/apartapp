import { expenseAccessSettingsSchema } from '@contracts/expense'
import { requireActor } from '../../../infrastructure/auth/actor'
import { setExpenseAccess } from '../../../modules/auth/expense-access.service'

const schema = expenseAccessSettingsSchema

export default defineEventHandler(async event => {
  const actor = await requireActor(event)
  const data = schema.parse(await readBody(event))
  return setExpenseAccess(actor, getRouterParam(event, 'id')!, data.expensesEnabled, data.expenseApartmentIds)
})
