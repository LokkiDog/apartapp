import { and, eq, exists, gt, inArray, isNull, lt, not, or } from 'drizzle-orm'
import Decimal from 'decimal.js'
import { importedStayUpdateInputSchema, stayCreateInputSchema, stayUpdateInputSchema, type StayListQuery } from '@contracts/crm'
import { canManageApartment, isAssignedToApartment, managedApartmentIds, requireRole, type Actor } from '../../infrastructure/auth/actor'
import { writeAuditLog } from '../../infrastructure/audit/log'
import { db } from '../../infrastructure/database/client'
import { apartmentManagers, apartments, cashTaskDetails, cleanings, financialEntries, icalIgnoredEvents, specialServices, stayServices, stays, tasks, users } from '../../infrastructure/database/schema'
import { administratorsForOrganization, notifyUsers } from '../../infrastructure/notification/publish'
import { createFinancialEntry, getManagerTeamSnapshot } from '../finance/finance.service'
import { serializeApartment } from '../apartment/apartment-view'
import { buildStayServiceSnapshot } from './stay-service-snapshot'
import { refreshAutomaticCleaningUrgency } from '../cleaning/cleaning-urgency'
import { reconcileCleaningGuestPreparation } from '../cleaning/guest-preparation'
import { syncCashTasksForStay } from '../task/cash-task.service'
import { getSelectedStayGuest, resolveStayGuest } from '../guest/guest.service'
import { assertNoStayOverlap, lockBookingApartment } from './stay-scheduling'
import { deleteWorkRecordData, removeWorkRecordFiles } from '../work/work-record.service'
import { sofiaToday } from '../cleaning/checklist-template'
import { publishCleaningChange } from '../cleaning/cleaning-events'
import type { Connection } from '../auth/email-reservation'

function visibleStay<T extends { guestId: string | null }>(actor: Actor, stay: T) {
  if (actor.guestsEnabled && actor.roles.includes('administrator')) return stay
  const { guestId: _guestId, ...visible } = stay
  return visible
}

async function serviceSnapshots(serviceIds: string[], organizationId: string, connection: Connection | typeof db = db) {
  if (!serviceIds.length) return []
  const services = await connection.select().from(specialServices).where(and(eq(specialServices.organizationId, organizationId), inArray(specialServices.id, serviceIds), eq(specialServices.active, true)))
  if (services.length !== serviceIds.length) throw createError({ statusCode: 400, statusMessage: 'Некоторые услуги недоступны' })
  return services
}

export async function listStays(actor: Actor, query: StayListQuery = {}, stayId?: string) {
  requireRole(actor, 'administrator', 'manager')
  const criteria = [eq(stays.organizationId, actor.organizationId), eq(stays.state, 'active')]
  if (stayId) criteria.push(eq(stays.id, stayId))
  const managedIds = await managedApartmentIds(actor)
  if (managedIds) {
    if (!managedIds.length) return []
    criteria.push(inArray(stays.apartmentId, managedIds))
  } else if (query.onlyMine) {
    criteria.push(exists(db.select({ apartmentId: apartmentManagers.apartmentId })
      .from(apartmentManagers)
      .where(and(
        eq(apartmentManagers.apartmentId, stays.apartmentId),
        eq(apartmentManagers.organizationId, actor.organizationId),
        eq(apartmentManagers.userId, actor.id)
      ))))
  }
  if (query.onlyVika) {
    requireRole(actor, 'administrator')
    if (actor.vikaEnabled) {
      criteria.push(exists(db.select({ apartmentId: apartmentManagers.apartmentId })
        .from(apartmentManagers)
        .innerJoin(users, eq(apartmentManagers.userId, users.id))
        .where(and(
          eq(apartmentManagers.apartmentId, stays.apartmentId),
          eq(apartmentManagers.organizationId, actor.organizationId),
          eq(users.organizationId, actor.organizationId),
          eq(users.isVika, true)
        ))))
    }
  }
  if (query.from) {
    const inRange = gt(stays.checkOutOn, query.from)
    const missingCleaning = not(exists(db.select({ id: cleanings.id }).from(cleanings).where(and(eq(cleanings.stayId, stays.id), eq(cleanings.organizationId, actor.organizationId)))))
    criteria.push((query.includeUncleaned ? or(inRange, missingCleaning) : inRange)!)
  }
  if (query.to) criteria.push(lt(stays.checkInOn, query.to))
  if (query.apartmentIds) criteria.push(inArray(stays.apartmentId, query.apartmentIds))
  const rows = await db.query.stays.findMany({ where: and(...criteria), with: { apartment: { with: { hotel: true, managerAssignments: { with: { manager: { columns: { id: true, name: true } } } } } }, services: true, cleaning: { columns: { id: true, status: true, scheduledOn: true } } }, orderBy: (stays, { asc }) => [asc(stays.checkInOn)] })
  const cashTaskRows = rows.length
    ? await db.select({ stayId: cashTaskDetails.stayId, collectedAt: cashTaskDetails.collectedAt })
        .from(cashTaskDetails)
        .where(and(eq(cashTaskDetails.organizationId, actor.organizationId), inArray(cashTaskDetails.stayId, rows.map(stay => stay.id))))
    : []
  const cashTaskStateByStayId = new Map<string, 'pending' | 'collected'>()
  for (const cashTask of cashTaskRows) {
    if (!cashTask.stayId) continue
    if (cashTask.collectedAt) cashTaskStateByStayId.set(cashTask.stayId, 'collected')
    else if (!cashTaskStateByStayId.has(cashTask.stayId)) cashTaskStateByStayId.set(cashTask.stayId, 'pending')
  }
  return rows
    .filter(stay => !query.hotelId || stay.apartment.hotelId === query.hotelId)
    .map(stay => {
      const apartment = serializeApartment(stay.apartment)
      const hasCleaning = Boolean(stay.cleaning?.id)
      const cashTaskState = cashTaskStateByStayId.get(stay.id) ?? 'none'
      if (actor.roles.includes('administrator')) return { ...visibleStay(actor, stay), apartment, hasCleaning, cashTaskState }
      const { cleaning: _cleaning, guestId: _guestId, ...safeStay } = stay
      return { ...safeStay, apartment, hasCleaning, cashTaskState }
    })
}

export async function getStayDetails(actor: Actor, id: string) {
  requireRole(actor, 'administrator', 'manager')
  if (!actor.roles.includes('administrator')) {
    const [stay] = await listStays(actor, {}, id)
    if (!stay) throw createError({ statusCode: 404, statusMessage: 'Booking not found' })
    return stay
  }
  const stay = await db.query.stays.findFirst({
    where: and(eq(stays.id, id), eq(stays.organizationId, actor.organizationId)),
    with: { apartment: { with: { hotel: true } }, services: true, cleaning: { columns: { id: true, status: true, scheduledOn: true } } },
  })
  if (!stay) throw createError({ statusCode: 404, statusMessage: 'Booking not found' })
  return visibleStay(actor, { ...stay, hasCleaning: Boolean(stay.cleaning?.id) })
}

export async function createStay(actor: Actor, input: unknown) {
  requireRole(actor, 'administrator', 'manager')
  const data = stayCreateInputSchema.parse(input)
  if (!(await isAssignedToApartment(actor, data.apartmentId))) throw createError({ statusCode: 403, statusMessage: 'Бронирование можно создать только для своего апартамента' })
  const services = await serviceSnapshots(data.serviceIds, actor.organizationId)
  const cashAmountEur = data.cashAmountEur ?? Number(services.reduce((sum, service) => sum.plus(service.priceEur), new Decimal(0)).toDecimalPlaces(2))
  const { serviceIds: _serviceIds, guestId: selectedGuestId, ...stayData } = data
  const stay = await db.transaction(async tx => {
    await lockBookingApartment(tx, actor.organizationId, data.apartmentId)
    await assertNoStayOverlap(tx, actor.organizationId, data.apartmentId, data.checkInOn, data.checkOutOn)
    const guest = selectedGuestId ? await getSelectedStayGuest(tx, actor, selectedGuestId) : null
    const guestId = guest?.id ?? await resolveStayGuest(tx, actor.organizationId, data.guestName, data.guestPhone, data.guestEmail ?? '')
    const guestDetails = guest ? { guestName: guest.name, guestPhone: guest.phone, guestEmail: guest.email } : {}
    const [created] = await tx.insert(stays).values({ ...stayData, ...guestDetails, guestId, organizationId: actor.organizationId, cashAmountEur, createdById: actor.id }).returning()
    if (!created) throw createError({ statusCode: 500, statusMessage: 'Не удалось создать заезд' })
    const snapshots = services.length
      ? await tx.insert(stayServices).values(services.map(service => buildStayServiceSnapshot(created.id, service))).returning()
      : []
    for (const service of snapshots) {
      await createFinancialEntry({ organizationId: actor.organizationId, apartmentId: created.apartmentId, type: 'guest_service_charge', visibility: 'administrator', amountEur: service.priceEurSnapshot, occurredOn: created.checkInOn, description: `Допуслуга: ${service.nameSnapshot}`, sourceType: 'stay_service', sourceId: service.id, createdById: actor.id }, tx)
    }
    return created
  })
  await writeAuditLog({ organizationId: actor.organizationId, actorId: actor.id, action: 'stay.created', entityType: 'stay', entityId: stay.id })
  await refreshAutomaticCleaningUrgency(actor.organizationId, stay.apartmentId, [stay.checkInOn, stay.checkOutOn])
  await reconcileCleaningGuestPreparation(actor, stay.apartmentId)
  if (actor.roles.includes('manager')) await notifyUsers({ organizationId: actor.organizationId, userIds: await administratorsForOrganization(actor.organizationId), type: 'stay_changed', eventKey: 'booking_created', title: 'Новый заезд', body: {"ru": "Собственник создал новый заезд", "en": "The owner created a new booking", "he": "בעל הנכס יצר הזמנה חדשה"}, href: `/calendar` })
  return visibleStay(actor, stay)
}

function stayChangedError() {
  return createError({ statusCode: 409, statusMessage: 'Бронирование изменилось. Откройте его заново', data: { code: 'STAY_CHANGED' } })
}

export async function updateStay(actor: Actor, stayId: string, input: unknown) {
  requireRole(actor, 'administrator', 'manager')
  const { organizationId } = actor
  const where = and(eq(stays.id, stayId), eq(stays.organizationId, organizationId))
  const target = await db.query.stays.findFirst({ where, columns: { apartmentId: true, source: true } })
  if (!target) throw createError({ statusCode: 404, statusMessage: 'Заезд не найден' })
  if (!(await canManageApartment(actor, target.apartmentId))) throw createError({ statusCode: 403, statusMessage: 'Нет доступа к заезду' })

  const imported = target.source === 'ical'
  const { expectedApartmentId, ...data } = (imported ? importedStayUpdateInputSchema : stayUpdateInputSchema).parse(input)
  if (expectedApartmentId !== undefined && expectedApartmentId !== target.apartmentId) throw stayChangedError()
  const moving = data.apartmentId !== target.apartmentId
  const { existing, updated } = await db.transaction(async tx => {
    const apartmentIds = moving ? [target.apartmentId, data.apartmentId].sort() : [target.apartmentId]
    for (const apartmentId of apartmentIds) await lockBookingApartment(tx, organizationId, apartmentId)
    const existing = await tx.query.stays.findFirst({ where, with: { services: true } })
    if (!existing || (existing.source === 'ical' && existing.state !== 'active')) throw createError({ statusCode: 404, statusMessage: 'Заезд не найден' })
    if (existing.apartmentId !== target.apartmentId || existing.source !== target.source) throw stayChangedError()
    if (moving) {
      if (existing.state !== 'active') throw stayChangedError()
      if (!(await canManageApartment(actor, existing.apartmentId, tx))) throw createError({ statusCode: 403, statusMessage: 'Нет доступа к заезду', data: { code: 'STAY_MOVE_FORBIDDEN' } })
      const cleaning = await tx.query.cleanings.findFirst({
        where: and(eq(cleanings.organizationId, organizationId), eq(cleanings.stayId, stayId)),
        columns: { id: true }
      })
      if (cleaning) throw createError({ statusCode: 409, statusMessage: 'Смена апартамента недоступна, так как назначена уборка', data: { code: 'STAY_HAS_CLEANING' } })
      if (imported) throw createError({ statusCode: 409, statusMessage: 'Измените апартамент в системе бронирования', data: { code: 'STAY_IMPORTED' } })
      if (!(await isAssignedToApartment(actor, data.apartmentId, tx))) {
        throw createError({ statusCode: 403, message: 'Бронь можно перенести только в свой апартамент', data: { code: 'STAY_MOVE_OWN_APARTMENT' } })
      }
      const destination = await tx.query.apartments.findFirst({
        where: and(eq(apartments.id, data.apartmentId), eq(apartments.organizationId, organizationId), eq(apartments.status, 'active')),
        columns: { id: true }
      })
      if (!destination) throw createError({ statusCode: 409, statusMessage: 'Выбранный апартамент недоступен', data: { code: 'STAY_APARTMENT_UNAVAILABLE' } })
    }
    if (!imported || data.checkInOn !== existing.checkInOn || data.checkOutOn !== existing.checkOutOn) {
      await assertNoStayOverlap(tx, organizationId, data.apartmentId, data.checkInOn, data.checkOutOn, stayId)
    }

    const requestedServiceIds = new Set(data.serviceIds)
    const existingServiceIds = new Set(existing.services.map(service => service.specialServiceId))
    const addedServices = await serviceSnapshots(data.serviceIds.filter(id => !existingServiceIds.has(id)), organizationId, tx)
    const retainedServices = existing.services.filter(service => requestedServiceIds.has(service.specialServiceId))
    const removedServices = existing.services.filter(service => !requestedServiceIds.has(service.specialServiceId))
    const selectedServiceTotal = addedServices.reduce((sum, service) => sum.plus(service.priceEur), new Decimal(0))
      .plus(retainedServices.reduce((sum, service) => sum.plus(service.priceEurSnapshot), new Decimal(0)))
    const cashAmountEur = data.cashAmountEur ?? Number(selectedServiceTotal.toDecimalPlaces(2))
    const { serviceIds: _serviceIds, ...stayData } = data
    const manuallyChanged = addedServices.length > 0 || removedServices.length > 0
      || (data.cashAmountEur !== undefined && data.cashAmountEur !== existing.cashAmountEur)
      || Object.entries(stayData).some(([key, value]) => value !== undefined && value !== existing[key as keyof typeof stayData])
    const [updatedStay] = await tx.update(stays).set({
      ...stayData, cashAmountEur, updatedAt: new Date(),
      ...(imported ? {
        icalRemoteCheckInOn: existing.icalRemoteCheckInOn ?? existing.checkInOn,
        icalRemoteCheckOutOn: existing.icalRemoteCheckOutOn ?? existing.checkOutOn,
        icalLocallyEdited: existing.icalLocallyEdited || manuallyChanged,
        icalDateConflict: existing.icalDateConflict && (data.checkInOn !== existing.icalRemoteCheckInOn || data.checkOutOn !== existing.icalRemoteCheckOutOn)
      } : {})
    }).where(where).returning()

    if (!updatedStay) throw createError({ statusCode: 404, statusMessage: 'Booking not found' })

    if (removedServices.length) {
      const removedIds = removedServices.map(service => service.id)
      await tx.delete(financialEntries).where(and(eq(financialEntries.organizationId, organizationId), eq(financialEntries.sourceType, 'stay_service'), inArray(financialEntries.sourceId, removedIds)))
      await tx.delete(stayServices).where(inArray(stayServices.id, removedIds))
    }

    if (retainedServices.length) {
      const apartmentChange = moving ? {
        apartmentId: data.apartmentId,
        managerTeamSnapshot: await getManagerTeamSnapshot(organizationId, data.apartmentId, tx)
      } : {}
      await tx.update(financialEntries)
        .set({ occurredOn: data.checkInOn, ...apartmentChange })
        .where(and(eq(financialEntries.organizationId, organizationId), eq(financialEntries.sourceType, 'stay_service'), inArray(financialEntries.sourceId, retainedServices.map(service => service.id))))
    }

    const addedSnapshots = addedServices.length
      ? await tx.insert(stayServices).values(addedServices.map(service => buildStayServiceSnapshot(stayId, service))).returning()
      : []
    for (const service of addedSnapshots) {
      await createFinancialEntry({ organizationId: actor.organizationId, apartmentId: data.apartmentId, type: 'guest_service_charge', visibility: 'administrator', amountEur: service.priceEurSnapshot, occurredOn: data.checkInOn, description: `Допуслуга: ${service.nameSnapshot}`, sourceType: 'stay_service', sourceId: service.id, createdById: actor.id }, tx)
    }
    return { existing, updated: updatedStay }
  })
  await writeAuditLog({
    organizationId, actorId: actor.id, action: 'stay.updated', entityType: 'stay', entityId: stayId,
    ...(moving ? { payload: { fromApartmentId: existing.apartmentId, toApartmentId: updated.apartmentId } } : {})
  })
  if (moving) {
    await refreshAutomaticCleaningUrgency(organizationId, existing.apartmentId, [existing.checkInOn, existing.checkOutOn])
    await reconcileCleaningGuestPreparation(actor, existing.apartmentId)
  }
  const affectedDates = moving
    ? [updated.checkInOn, updated.checkOutOn]
    : [existing.checkInOn, existing.checkOutOn, updated.checkInOn, updated.checkOutOn]
  await refreshAutomaticCleaningUrgency(organizationId, updated.apartmentId, affectedDates)
  await reconcileCleaningGuestPreparation(actor, updated.apartmentId)
  await syncCashTasksForStay(actor, stayId)
  if (actor.roles.includes('manager')) await notifyUsers({ organizationId: actor.organizationId, userIds: await administratorsForOrganization(actor.organizationId), type: 'stay_changed', eventKey: 'booking_updated', title: 'Заезд изменен', body: {"ru": "Собственник изменил заезд", "en": "The owner changed a booking", "he": "בעל הנכס שינה הזמנה"}, href: '/calendar' })
  return visibleStay(actor, updated)
}

export async function deleteStay(actor: Actor, stayId: string) {
  requireRole(actor, 'administrator', 'manager')
  const { organizationId } = actor
  const where = and(eq(stays.id, stayId), eq(stays.organizationId, organizationId))
  const target = await db.query.stays.findFirst({ where, columns: { apartmentId: true } })
  if (!target) throw createError({ statusCode: 404, statusMessage: 'Заезд не найден' })
  if (!(await canManageApartment(actor, target.apartmentId))) throw createError({ statusCode: 403, statusMessage: 'Нет доступа к заезду' })

  const { stay, storageKeys, cleaningEvent } = await db.transaction(async tx => {
    await lockBookingApartment(tx, organizationId, target.apartmentId)
    const stay = await tx.query.stays.findFirst({ where, with: { services: { columns: { id: true } } } })
    if (!stay) throw createError({ statusCode: 404, statusMessage: 'Заезд не найден' })
    if (stay.apartmentId !== target.apartmentId) throw stayChangedError()
    if (!actor.roles.includes('administrator') && stay.checkInOn <= sofiaToday()) {
      throw createError({ statusCode: 403, statusMessage: 'Владелец может удалить только бронирование до даты заезда' })
    }

    if (stay.source === 'ical' && stay.icalFeedId && stay.icalUid) {
      await tx.insert(icalIgnoredEvents).values({ organizationId, feedId: stay.icalFeedId, uid: stay.icalUid }).onConflictDoNothing()
    }
    const cleaning = await tx.query.cleanings.findFirst({
      where: and(eq(cleanings.organizationId, organizationId), eq(cleanings.stayId, stayId)),
      with: { apartment: { columns: { name: true } }, assignments: { columns: { cleanerId: true } } }
    })
    const cleaningEvent = cleaning && {
      id: cleaning.id, organizationId, apartmentId: cleaning.apartmentId, apartmentName: cleaning.apartment.name,
      scheduledOn: cleaning.scheduledOn, cleanerIds: cleaning.assignments.map(assignment => assignment.cleanerId)
    }
    await tx.update(tasks).set({ status: 'canceled', updatedAt: new Date() }).where(and(
      eq(tasks.organizationId, organizationId), inArray(tasks.status, ['open', 'in_progress']),
      inArray(tasks.id, tx.select({ id: cashTaskDetails.taskId }).from(cashTaskDetails).where(and(
        eq(cashTaskDetails.organizationId, organizationId), isNull(cashTaskDetails.collectedAt),
        or(eq(cashTaskDetails.stayId, stayId), cleaning ? eq(cashTaskDetails.cleaningId, cleaning.id) : undefined)
      )))
    ))
    const storageKeys = cleaning ? await deleteWorkRecordData(tx, organizationId, 'cleaning', cleaning.id) : []
    if (stay.services.length) {
      await tx.delete(financialEntries).where(and(
        eq(financialEntries.organizationId, organizationId), eq(financialEntries.sourceType, 'stay_service'),
        inArray(financialEntries.sourceId, stay.services.map(service => service.id))
      ))
    }
    await tx.delete(stays).where(where)
    return { stay, storageKeys, cleaningEvent }
  })

  await removeWorkRecordFiles(storageKeys)
  await writeAuditLog({ organizationId, actorId: actor.id, action: 'stay.deleted', entityType: 'stay', entityId: stayId })
  await refreshAutomaticCleaningUrgency(organizationId, stay.apartmentId, [stay.checkInOn, stay.checkOutOn])
  await reconcileCleaningGuestPreparation(actor, stay.apartmentId)
  if (cleaningEvent) await publishCleaningChange({ actor, before: cleaningEvent, reason: 'deleted' })
  return { ok: true }
}
