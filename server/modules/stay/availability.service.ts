import { and, eq, gt, gte, inArray, lt } from 'drizzle-orm'
import { availabilitySchema, type AvailabilityResult } from '../../../shared/contracts/availability'
import { amenityCodes } from '../../../shared/contracts/amenities'
import { requireRole, type Actor } from '../../infrastructure/auth/actor'
import { db } from '../../infrastructure/database/client'
import { apartmentManagers, apartmentPublications, apartments, apartmentTypes, hotels, publicSites, stays, users } from '../../infrastructure/database/schema'
import { sofiaToday } from '../cleaning/checklist-template'
import { freeWindows, searchRange } from './availability'

export async function searchAvailability(actor: Actor, input: unknown, today = sofiaToday()): Promise<AvailabilityResult[]> {
  requireRole(actor, 'administrator', 'manager')
  const parsed = availabilitySchema.safeParse(input)
  if (!parsed.success || parsed.data.from < today) throw createError({ statusCode: 400, statusMessage: 'Invalid availability query' })
  const q = parsed.data
  const org = actor.organizationId
  if (q.onlyVika) {
    requireRole(actor, 'administrator')
    if (!actor.vikaEnabled) return []
  }
  const assigned = db.select({ id: apartmentManagers.apartmentId }).from(apartmentManagers)
    .where(and(eq(apartmentManagers.organizationId, org), eq(apartmentManagers.userId, actor.id)))
  const vika = db.select({ id: apartmentManagers.apartmentId }).from(apartmentManagers)
    .innerJoin(users, and(eq(users.id, apartmentManagers.userId), eq(users.organizationId, org)))
    .where(and(eq(apartmentManagers.organizationId, org), eq(users.isVika, true)))
  const rows = await db.select({
    id: apartments.id, name: apartments.name, hotel: hotels.name, type: apartmentTypes.name,
    rooms: apartments.rooms, capacity: apartments.capacity, amenities: apartmentPublications.amenities,
    published: apartmentPublications.published, slug: apartmentPublications.slug, website: publicSites.websiteUrl
  }).from(apartments)
    .innerJoin(hotels, and(eq(hotels.id, apartments.hotelId), eq(hotels.organizationId, org), eq(hotels.status, 'active')))
    .innerJoin(apartmentTypes, and(eq(apartmentTypes.id, apartments.apartmentTypeId), eq(apartmentTypes.organizationId, org)))
    .leftJoin(apartmentPublications, and(eq(apartmentPublications.apartmentId, apartments.id), eq(apartmentPublications.organizationId, org)))
    .leftJoin(publicSites, and(eq(publicSites.organizationId, org), eq(publicSites.enabled, true)))
    .where(and(eq(apartments.organizationId, org), eq(apartments.status, 'active'),
      gte(apartments.capacity, q.adultCount + q.childCount), gte(apartments.rooms, q.rooms),
      !actor.roles.includes('administrator') || q.onlyMine ? inArray(apartments.id, assigned) : undefined,
      q.onlyVika ? inArray(apartments.id, vika) : undefined,
      q.hotelIds.length ? inArray(apartments.hotelId, q.hotelIds) : undefined,
      q.typeIds.length ? inArray(apartments.apartmentTypeId, q.typeIds) : undefined,
      q.apartmentIds.length ? inArray(apartments.id, q.apartmentIds) : undefined))
  const matches = rows.filter(row => q.amenities.every(code => row.amenities?.includes(code)))
  if (!matches.length) return []
  const range = searchRange(q, today)
  const booked = await db.select({ id: stays.apartmentId, checkInOn: stays.checkInOn, checkOutOn: stays.checkOutOn })
    .from(stays).where(and(eq(stays.organizationId, org), eq(stays.state, 'active'),
      inArray(stays.apartmentId, matches.map(row => row.id)), lt(stays.checkInOn, range.to), gt(stays.checkOutOn, range.from)))
  const byApartment = new Map<string, typeof booked>()
  for (const stay of booked) {
    const group = byApartment.get(stay.id) ?? []
    group.push(stay)
    byApartment.set(stay.id, group)
  }
  return matches.flatMap(({ published, slug, website, amenities, ...room }) => {
    const windows = freeWindows(q, byApartment.get(room.id) ?? [], today)
    const url = published && website && slug ? `${website}/apartments/${slug}` : null
    return windows.length ? [{ ...room, amenities: amenityCodes.filter(code => amenities?.includes(code)), url, windows }] : []
  })
}
