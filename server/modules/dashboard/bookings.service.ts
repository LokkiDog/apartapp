import { and, asc, eq, gte, inArray, lt, max, min, ne, or } from 'drizzle-orm'
import { requireRole, type Actor } from '../../infrastructure/auth/actor'
import { db } from '../../infrastructure/database/client'
import { apartments, apartmentManagers, cleaningGuestPreparations, cleanings, stays, users } from '../../infrastructure/database/schema'
import { currentIcalOverlaps } from '../calendar-import/ical.service'
import { listIcalDateConflicts } from '../calendar-import/ical-date-conflicts'
import { buildBookings } from './bookings-model'
import { operationsDate, shiftOperationsDate } from './operations-model'

export async function dashboardBookings(actor: Actor, filters: { onlyMine?: boolean; onlyVika?: boolean }, now = new Date()) {
  requireRole(actor, 'administrator')
  const org = actor.organizationId
  const today = operationsDate(now)
  const end = shiftOperationsDate(today, 7)
  const vika = actor.vikaEnabled && await db.query.users.findFirst({
    where: and(eq(users.organizationId, org), eq(users.isVika, true)), columns: { id: true }
  })
  const showVika = Boolean(vika && vika.id !== actor.id)
  const managedBy = (userId: string) => inArray(apartments.id, db.select({ id: apartmentManagers.apartmentId })
    .from(apartmentManagers).where(and(eq(apartmentManagers.organizationId, org), eq(apartmentManagers.userId, userId))))
  const rows = await db.query.apartments.findMany({
    where: and(eq(apartments.organizationId, org), eq(apartments.status, 'active'),
      filters.onlyMine ? managedBy(actor.id) : undefined,
      filters.onlyVika && showVika && vika ? managedBy(vika.id) : undefined),
    columns: { id: true, name: true }, with: { hotel: { columns: { name: true } } }, orderBy: [asc(apartments.name)]
  })
  const properties = rows.map(a => ({ ...a, hotel: a.hotel.name }))
  const ids = rows.map(a => a.id)
  if (!ids.length) return buildBookings({ apartments: [], stays: [], cleanings: [], previous: new Map(), next: new Map(), conflicts: [], showVika }, now)
  const active = and(eq(stays.organizationId, org), eq(stays.state, 'active'), inArray(stays.apartmentId, ids))
  const [week, previous, next, overlaps, changes] = await Promise.all([
    db.query.stays.findMany({
      where: and(active, gte(stays.checkOutOn, today), lt(stays.checkInOn, end)),
      columns: { id: true, apartmentId: true, checkInOn: true, checkOutOn: true, guestName: true, adultCount: true, childCount: true },
      orderBy: [asc(stays.checkInOn), asc(stays.id)]
    }),
    db.select({ id: stays.apartmentId, date: max(stays.checkOutOn) }).from(stays)
      .where(and(active, lt(stays.checkOutOn, today))).groupBy(stays.apartmentId),
    db.select({ id: stays.apartmentId, date: min(stays.checkInOn) }).from(stays)
      .where(and(active, gte(stays.checkInOn, end))).groupBy(stays.apartmentId),
    currentIcalOverlaps(actor), listIcalDateConflicts(actor)
  ])
  const incoming = week.filter(s => s.checkInOn >= today)
  const preparations = incoming.length ? await db.query.cleanings.findMany({
    where: and(eq(cleanings.organizationId, org), inArray(cleanings.apartmentId, incoming.map(s => s.apartmentId)),
      lt(cleanings.scheduledOn, end), or(ne(cleanings.status, 'completed'), gte(cleanings.scheduledOn, today),
        inArray(cleanings.id, db.select({ id: cleaningGuestPreparations.cleaningId }).from(cleaningGuestPreparations)
          .where(and(eq(cleaningGuestPreparations.organizationId, org), inArray(cleaningGuestPreparations.stayId, incoming.map(s => s.id))))))),
    columns: { apartmentId: true, scheduledOn: true, status: true, completedAt: true },
    with: { assignments: { columns: { cleanerId: true } }, guestPreparation: { columns: { stayId: true, checkInOn: true, capturedAt: true } } }
  }) : []
  const dates = (values: typeof previous) => new Map(values.map(row => [row.id, row.date!]))
  return buildBookings({ apartments: properties, stays: week, cleanings: preparations, previous: dates(previous),
    next: dates(next), conflicts: [...overlaps, ...changes], showVika }, now)
}
