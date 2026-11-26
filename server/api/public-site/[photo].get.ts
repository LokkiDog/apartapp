import { requireActor } from '../../infrastructure/auth/actor'
import { parseSitePhotoSlot, settingsSitePhoto } from '../../modules/publication/public-site.service'

export default defineEventHandler(async event => {
  const actor = await requireActor(event)
  setHeader(event, 'cache-control', 'no-store')
  setHeader(event, 'content-type', 'image/webp')
  return settingsSitePhoto(actor, parseSitePhotoSlot(getRouterParam(event, 'photo')))
})
