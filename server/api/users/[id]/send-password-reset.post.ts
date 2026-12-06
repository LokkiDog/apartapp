import { createError, getRouterParam } from 'h3'
import { userSettingsIdSchema } from '@contracts/user-settings'
import { requireActor } from '../../../infrastructure/auth/actor'
import { sendUserPasswordReset } from '../../../modules/auth/account.service'

export default defineEventHandler(async event => {
  const actor = await requireActor(event)
  const id = userSettingsIdSchema.safeParse(getRouterParam(event, 'id'))
  if (!id.success) throw createError({ statusCode: 404 })
  return sendUserPasswordReset(actor, id.data)
})
