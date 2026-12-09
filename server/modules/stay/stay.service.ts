import { and, eq, exists, gt, inArray, lt, ne, not, or } from 'drizzle-orm'
import Decimal from 'decimal.js'
import { stayCreateInputSchema, stayInputSchema, type StayListQuery } from '@contracts/crm'
import { canManageApartment, isAssignedToApartment, managedApartmentIds, requireRole, type Actor } from '../../infrastructure/auth/actor'
import { writeAuditLog } from '../../infrastructure/audit/log'
import { db } from '../../infrastructure/database/client'
import { apartmentManagers, cashTaskDetails, cleaningAssignments, cleanings, financialEntries, inventoryLots, inventoryMovements, specialServices, stayServices, stays, users } from '../../infrastructure/database/schema'
import { administratorsForOrganization, notifyUsers } from '../../infrastructure/notification/publish'
import { createFinancialEntry } from '../finance/finance.service'
import { serializeApartment } from '../apartment/apartment-view'
import { buildStayServiceSnapshot } from './stay-service-snapshot'
import { refreshAutomaticCleaningUrgency } from '../cleaning/cleaning-urgency'
import { reconcileCleaningGuestPreparation } from '../cleaning/guest-preparation'
import { syncCashTasksForStay } from '../task/cash-task.service'
import { getSelectedStayGuest, resolveStayGuest } from '../guest/guest.service'

function visibleStay<T extends { guestId: string | null }>(actor: Actor, stay: T) {
  if (actor.guestsEnabled && actor.roles.includes('administrator')) return stay
  const { guestId: _guestId, ...visible } = stay
  return visible
}

async function assertNoOverlap(organizationId: string, apartmentId: string, checkInOn: string, checkOutOn: string, exceptId?: string) {
  const criteria = [eq(stays.organizationId, organizationId), eq(stays.apartmentId, apartmentId), eq(stays.state, 'active'), lt(stays.checkInOn, checkOutOn), gt(stays.checkOutOn, checkInOn)]
  if (exceptId) criteria.push(ne(stays.id, exceptId))
  const conflict = await db.query.stays.findFirst({ where: and(...criteria) })
  if (conflict) throw createError({ statusCode: 409, statusMessage: 'Заезд пересекается с существующим бронированием' })
}

async function serviceSnapshots(serviceIds: string[], organizationId: string) {
  if (!serviceIds.length) return []
  const services = await db.select().from(specialServices).where(and(eq(specialServices.organizationId, organizationId), inArray(specialServices.id, serviceIds), eq(specialServices.active, true)))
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
  }
  if (query.onlyVika) {
    requireRole(actor, 'administrator')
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
      return { ...safeStay, apartment, cashTaskState }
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
  return visibleStay(actor, stay)
}

export async function createStay(actor: Actor, input: unknown) {
  requireRole(actor, 'administrator', 'manager')
  const data = stayCreateInputSchema.parse(input)
  if (!(await isAssignedToApartment(actor, data.apartmentId))) throw createError({ statusCode: 403, statusMessage: 'Бронирование можно создать только для своего апартамента' })
  await assertNoOverlap(actor.organizationId, data.apartmentId, data.checkInOn, data.checkOutOn)
  const services = await serviceSnapshots(data.serviceIds, actor.organizationId)
  const cashAmountEur = data.cashAmountEur ?? Number(services.reduce((sum, service) => sum.plus(service.priceEur), new Decimal(0)).toDecimalPlaces(2))
  const { serviceIds: _serviceIds, guestId: selectedGuestId, ...stayData } = data
  const stay = await db.transaction(async tx => {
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

export async function updateStay(actor: Actor, stayId: string, input: unknown) {
  const data = stayInputSchema.parse(input)
  const existing = await db.query.stays.findFirst({ where: and(eq(stays.id, stayId), eq(stays.organizationId, actor.organizationId)), with: { services: true } })
  if (!existing) throw createError({ statusCode: 404, statusMessage: 'Заезд не найден' })
  if (!(await canManageApartment(actor, existing.apartmentId))) throw createError({ statusCode: 403, statusMessage: 'Нет доступа к заезду' })
  if (data.apartmentId !== existing.apartmentId) throw createError({ statusCode: 400, statusMessage: 'Апартамент существующего заезда изменить нельзя' })
  await assertNoOverlap(actor.organizationId, existing.apartmentId, data.checkInOn, data.checkOutOn, stayId)
  const requestedServiceIds = new Set(data.serviceIds)
  const existingByServiceId = new Map(existing.services.map(service => [service.specialServiceId, service]))
  const addedServices = await serviceSnapshots(data.serviceIds.filter(serviceId => !existingByServiceId.has(serviceId)), actor.organizationId)
  const retainedServices = existing.services.filter(service => requestedServiceIds.has(service.specialServiceId))
  const selectedServiceTotal = retainedServices.reduce((sum, service) => sum.plus(service.priceEurSnapshot), new Decimal(0))
    .plus(addedServices.reduce((sum, service) => sum.plus(service.priceEur), new Decimal(0)))
  const cashAmountEur = data.cashAmountEur ?? Number(selectedServiceTotal.toDecimalPlaces(2))
  const { serviceIds: _serviceIds, ...stayData } = data
  const removedServices = existing.services.filter(service => !requestedServiceIds.has(service.specialServiceId))

  const updated = await db.transaction(async tx => {
    const [updatedStay] = await tx.update(stays).set({ ...stayData, cashAmountEur, updatedAt: new Date() }).where(and(eq(stays.id, stayId), eq(stays.organizationId, actor.organizationId))).returning()

    if (!updatedStay) throw createError({ statusCode: 404, statusMessage: 'Booking not found' })

    if (removedServices.length) {
      const removedIds = removedServices.map(service => service.id)
      await tx.delete(financialEntries).where(and(eq(financialEntries.sourceType, 'stay_service'), inArray(financialEntries.sourceId, removedIds)))
      await tx.delete(stayServices).where(inArray(stayServices.id, removedIds))
    }

    if (retainedServices.length) {
      await tx.update(financialEntries)
        .set({ occurredOn: data.checkInOn })
        .where(and(eq(financialEntries.sourceType, 'stay_service'), inArray(financialEntries.sourceId, retainedServices.map(service => service.id))))
    }

    const addedSnapshots = addedServices.length
      ? await tx.insert(stayServices).values(addedServices.map(service => buildStayServiceSnapshot(stayId, service))).returning()
      : []
    for (const service of addedSnapshots) {
      await createFinancialEntry({ organizationId: actor.organizationId, apartmentId: existing.apartmentId, type: 'guest_service_charge', visibility: 'administrator', amountEur: service.priceEurSnapshot, occurredOn: data.checkInOn, description: `Допуслуга: ${service.nameSnapshot}`, sourceType: 'stay_service', sourceId: service.id, createdById: actor.id }, tx)
    }
    return updatedStay
  })
  await writeAuditLog({ organizationId: actor.organizationId, actorId: actor.id, action: 'stay.updated', entityType: 'stay', entityId: stayId })
  await refreshAutomaticCleaningUrgency(actor.organizationId, existing.apartmentId, [existing.checkInOn, existing.checkOutOn, data.checkInOn, data.checkOutOn])
  await reconcileCleaningGuestPreparation(actor, existing.apartmentId)
  await syncCashTasksForStay(actor, stayId)
  if (actor.roles.includes('manager')) await notifyUsers({ organizationId: actor.organizationId, userIds: await administratorsForOrganization(actor.organizationId), type: 'stay_changed', eventKey: 'booking_updated', title: 'Заезд изменен', body: {"ru": "Собственник изменил заезд", "en": "The owner changed a booking", "he": "בעל הנכס שינה הזמנה"}, href: '/calendar' })
  return visibleStay(actor, updated)
}

export async function deleteStay(actor: Actor, stayId: string) {
  requireRole(actor, 'administrator', 'manager')
  const stay = await db.query.stays.findFirst({ where: and(eq(stays.id, stayId), eq(stays.organizationId, actor.organizationId)), with: { services: true } })
  if (!stay) throw createError({ statusCode: 404, statusMessage: 'Заезд не найден' })
  if (!(await canManageApartment(actor, stay.apartmentId))) throw createError({ statusCode: 403, statusMessage: 'Нет доступа к заезду' })
  if (!actor.roles.includes('administrator') && actor.roles.includes('manager')) {
    const today = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Sofia' }).format(new Date())
    if (stay.checkInOn <= today) throw createError({ statusCode: 403, statusMessage: 'Владелец может удалить только бронирование до даты заезда' })
  }
  await syncCashTasksForStay(actor, stayId)
  await db.transaction(async tx => {
    const cleaning = await tx.query.cleanings.findFirst({ where: eq(cleanings.stayId, stayId) })
    if (cleaning) {
      const usages = await tx.select().from(inventoryMovements).where(and(eq(inventoryMovements.sourceType, 'cleaning'), eq(inventoryMovements.sourceId, cleaning.id), eq(inventoryMovements.type, 'usage')))
      for (const usage of usages) {
        const unitCostEur = Number(new Decimal(usage.totalCostEur).dividedBy(usage.quantity).toDecimalPlaces(2, Decimal.ROUND_HALF_UP))
        await tx.insert(inventoryLots).values({ apartmentId: usage.apartmentId, consumableId: usage.consumableId, remainingQuantity: usage.quantity, unitCostEur })
      }
      await tx.delete(financialEntries).where(and(eq(financialEntries.sourceType, 'cleaning'), eq(financialEntries.sourceId, cleaning.id)))
      if (usages.length) await tx.delete(financialEntries).where(and(eq(financialEntries.sourceType, 'inventory_movement'), inArray(financialEntries.sourceId, usages.map(usage => usage.id))))
      await tx.delete(inventoryMovements).where(and(eq(inventoryMovements.sourceType, 'cleaning'), eq(inventoryMovements.sourceId, cleaning.id)))
      await tx.delete(cleaningAssignments).where(eq(cleaningAssignments.cleaningId, cleaning.id))
      await tx.delete(cleanings).where(eq(cleanings.id, cleaning.id))
    }
    if (stay.services.length) await tx.delete(financialEntries).where(and(eq(financialEntries.sourceType, 'stay_service'), inArray(financialEntries.sourceId, stay.services.map(service => service.id))))
    await tx.delete(stays).where(eq(stays.id, stayId))
  })
  await writeAuditLog({ organizationId: actor.organizationId, actorId: actor.id, action: 'stay.deleted', entityType: 'stay', entityId: stayId })
  await refreshAutomaticCleaningUrgency(actor.organizationId, stay.apartmentId, [stay.checkInOn, stay.checkOutOn])
  await reconcileCleaningGuestPreparation(actor, stay.apartmentId)
  return { ok: true }
}
