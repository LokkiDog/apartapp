import { parseSitePhotoSlot, publicSitePhoto } from '../../modules/publication/public-site.service'

export default defineEventHandler(event => {
  setHeader(event, 'cache-control', 'no-store')
  setHeader(event, 'content-type', 'image/webp')
  return publicSitePhoto(getQuery(event).site, parseSitePhotoSlot(getRouterParam(event, 'sitePhoto')))
})
