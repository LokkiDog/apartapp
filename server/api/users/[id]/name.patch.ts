import { createError, getRouterParam, readBody } from 'h3'
import { userNameUpdateSchema, userSettingsIdSchema } from '@contracts/user-settings'
import { requireActor, requireRole } from '../../../infrastructure/auth/actor'
import { updateUserName } from '../../../modules/auth/user-settings.service'

export default defineEventHandler(async event => {
  const actor = await requireActor(event)
  requireRole(actor, 'administrator')
  const id = userSettingsIdSchema.safeParse(getRouterParam(event, 'id'))
  if (!id.success) throw createError({ statusCode: 404 })
  const result = userNameUpdateSchema.safeParse(await readBody(event))
  if (!result.success) throw createError({ statusCode: 400 })
  return updateUserName(actor, id.data, result.data.name)
})
