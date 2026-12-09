import { and, eq, inArray, isNotNull } from 'drizzle-orm'
import { icalDateDecisionSchema } from '@contracts/crm'
import { canManageApartment, managedApartmentIds, requireRole, type Actor } from '../../infrastructure/auth/actor'
import { db } from '../../infrastructure/database/client'
import { auditLogs, financialEntries, stayServices, stays } from '../../infrastructure/database/schema'
import { reconcileCleaningGuestPreparation } from '../cleaning/guest-preparation'
import { refreshAutomaticCleaningUrgency } from '../cleaning/cleaning-urgency'
import { assertNoStayOverlap, lockBookingApartment } from '../stay/stay-scheduling'
import { syncCashTasksForStay } from '../task/cash-task.service'

const dateConflictColumns = {
  id: true, apartmentId: true, checkInOn: true, checkOutOn: true,
  icalRemoteCheckInOn: true, icalRemoteCheckOutOn: true
} as const
const feedScopeColumns = { enabled: true, organizationId: true, apartmentId: true } as const

function dateRanges(stay: Pick<typeof stays.$inferSelect, 'checkInOn' | 'checkOutOn' | 'icalRemoteCheckInOn' | 'icalRemoteCheckOutOn'>) {
  if (!stay.icalRemoteCheckInOn || !stay.icalRemoteCheckOutOn) return null
  return {
    local: { checkInOn: stay.checkInOn, checkOutOn: stay.checkOutOn },
    remote: { checkInOn: stay.icalRemoteCheckInOn, checkOutOn: stay.icalRemoteCheckOutOn }
  }
}

export async function listIcalDateConflicts(actor: Actor) {
  requireRole(actor, 'administrator', 'manager')
  const apartmentIds = await managedApartmentIds(actor)
  if (apartmentIds?.length === 0) return []
  const conflicts = await db.query.stays.findMany({
    where: and(
      eq(stays.organizationId, actor.organizationId), eq(stays.source, 'ical'), eq(stays.state, 'active'),
      eq(stays.icalDateConflict, true), isNotNull(stays.icalRemoteCheckInOn), isNotNull(stays.icalRemoteCheckOutOn),
      apartmentIds ? inArray(stays.apartmentId, apartmentIds) : undefined
    ),
    columns: dateConflictColumns,
    with: {
      icalFeed: { columns: feedScopeColumns },
      apartment: { columns: { name: true }, with: { hotel: { columns: { name: true } } } }
    },
    orderBy: (stay, { asc }) => [asc(stay.checkInOn), asc(stay.id)]
  })
  return conflicts.flatMap(stay => {
    if (!stay.icalFeed?.enabled || stay.icalFeed.organizationId !== actor.organizationId || stay.icalFeed.apartmentId !== stay.apartmentId) return []
    const dates = dateRanges(stay)
    return dates ? [{
      kind: 'date_change' as const, id: stay.id, apartmentId: stay.apartmentId,
      apartmentName: stay.apartment.name, hotelName: stay.apartment.hotel.name, ...dates
    }] : []
  })
}

export async function resolveIcalDateConflict(actor: Actor, stayId: string, input: unknown) {
  requireRole(actor, 'administrator', 'manager')
  const { organizationId } = actor
  const data = icalDateDecisionSchema.parse(input)
  const where = and(eq(stays.id, stayId), eq(stays.organizationId, organizationId))
  const target = await db.query.stays.findFirst({ where, columns: { apartmentId: true } })
  if (!target) throw createError({ statusCode: 404, statusMessage: 'Бронирование не найдено' })
  if (!(await canManageApartment(actor, target.apartmentId))) throw createError({ statusCode: 403, statusMessage: 'Нет доступа к апартаменту' })

  await db.transaction(async tx => {
    await lockBookingApartment(tx, organizationId, target.apartmentId)
    const stay = await tx.query.stays.findFirst({
      where: and(where, eq(stays.source, 'ical'), eq(stays.state, 'active'), eq(stays.icalDateConflict, true)),
      columns: dateConflictColumns, with: { icalFeed: { columns: feedScopeColumns } }
    })
    const dates = stay && dateRanges(stay)
    if (!stay || !stay.icalFeed?.enabled || stay.icalFeed.organizationId !== organizationId || stay.icalFeed.apartmentId !== stay.apartmentId
      || !dates || dates.local.checkInOn !== data.local.checkInOn || dates.local.checkOutOn !== data.local.checkOutOn
      || dates.remote.checkInOn !== data.remote.checkInOn || dates.remote.checkOutOn !== data.remote.checkOutOn) {
      throw createError({ statusCode: 409, statusMessage: 'Даты изменились, проверьте конфликт ещё раз', data: { code: 'ICAL_DATES_CHANGED' } })
    }
    const accept = data.decision === 'accept_booking_dates'
    if (accept) {
      await assertNoStayOverlap(tx, organizationId, stay.apartmentId, dates.remote.checkInOn, dates.remote.checkOutOn, stayId)
      await tx.update(financialEntries).set({ occurredOn: dates.remote.checkInOn }).where(and(
        eq(financialEntries.organizationId, organizationId), eq(financialEntries.sourceType, 'stay_service'),
        inArray(financialEntries.sourceId, tx.select({ id: stayServices.id }).from(stayServices).where(eq(stayServices.stayId, stayId)))
      ))
    }
    await tx.update(stays).set({
      ...(accept ? dates.remote : {}), icalDateConflict: false, updatedAt: new Date()
    }).where(where)
    await tx.insert(auditLogs).values({
      organizationId, actorId: actor.id, action: 'ical_stay.dates_resolved', entityType: 'stay', entityId: stayId,
      payload: { decision: data.decision, ...dates }
    })
  })

  if (data.decision === 'accept_booking_dates') {
    await refreshAutomaticCleaningUrgency(organizationId, target.apartmentId, [data.local.checkInOn, data.local.checkOutOn, data.remote.checkInOn, data.remote.checkOutOn])
    await reconcileCleaningGuestPreparation(actor, target.apartmentId)
    await syncCashTasksForStay(actor, stayId)
  }
  return { ok: true }
}
