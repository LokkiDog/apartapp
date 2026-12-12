import { requireActor } from '../../../infrastructure/auth/actor'
import { listCleaningApartmentPhotos } from '../../../modules/cleaning/cleaning-apartment-photos.service'

export default defineEventHandler(async event => {
  const actor = await requireActor(event)
  setHeader(event, 'cache-control', 'private, no-store')
  return listCleaningApartmentPhotos(actor, getRouterParam(event, 'id'))
})
