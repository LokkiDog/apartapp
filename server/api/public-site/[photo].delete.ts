import { requireActor } from '../../infrastructure/auth/actor'
import { parseSitePhotoSlot, setSitePhoto } from '../../modules/publication/public-site.service'

export default defineEventHandler(async event => setSitePhoto(await requireActor(event), parseSitePhotoSlot(getRouterParam(event, 'photo')), null))
