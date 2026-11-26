import { requireActor, requireRole } from '../../infrastructure/auth/actor'
import { parseSitePhotoSlot, setSitePhoto } from '../../modules/publication/public-site.service'

export default defineEventHandler(async event => {
  const actor = await requireActor(event)
  requireRole(actor, 'administrator')
  const slot = parseSitePhotoSlot(getRouterParam(event, 'photo'))
  const file = (await readMultipartFormData(event))?.find(item => item.name === 'file')
  if (!file) throw createError({ statusCode: 400 })
  return setSitePhoto(actor, slot, file)
})
