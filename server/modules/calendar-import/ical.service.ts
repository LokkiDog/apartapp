import { and, eq, inArray, isNotNull, isNull, lt, gt, ne, or } from 'drizzle-orm'
import { z } from 'zod'
import { requireRole, canManageApartment, type Actor } from '../../infrastructure/auth/actor'
import { isClientActive } from '../../infrastructure/auth/platform'
import type { Connection } from '../auth/email-reservation'
import { db } from '../../infrastructure/database/client'
import { apartments, apartmentManagers, attachments, auditLogs, cashTaskDetails, cleaningAssignments, cleaningProblems, cleaningInventoryReports, cleanings, consumables, icalConflicts, icalFeeds, icalIgnoredEvents, financialEntries, inventoryMovements, stays, stayServices, tasks, organizations } from '../../infrastructure/database/schema'
import { administratorsForOrganization, notifyUsers } from '../../infrastructure/notification/publish'
import { writeAuditLog } from '../../infrastructure/audit/log'
import { fetchIcal } from './ical'
import { publishCleaningChangeForId } from '../cleaning/cleaning-events'
import { syncCashTasksForStay } from '../task/cash-task.service'
import { reconcileCleaningGuestPreparation } from '../cleaning/guest-preparation'
import { refreshAutomaticCleaningUrgency } from '../cleaning/cleaning-urgency'
import { lockBookingApartment } from '../stay/stay-scheduling'

const feedInput = z.union([
  z.object({ url: z.literal(''), deleteImportedStays: z.boolean().default(false) }),
  z.object({ url: z.url(), deleteImportedStays: z.literal(false).optional() })
])
const decisionInput = z.object({ decision: z.enum(['same', 'different', 'keep_aparts']), targetCleaningId: z.uuid().optional() })
const guestCountInput = z.object({ adultCount: z.number().int().min(1).max(50), childCount: z.number().int().min(0).max(50) })
const runningFeeds = new Set<string>()

export async function listIcalFeeds(actor: Actor) {
  requireRole(actor, 'administrator', 'manager')
  const rows = await db.query.icalFeeds.findMany({
    where: eq(icalFeeds.organizationId, actor.organizationId),
    with: { apartment: { with: { hotel: true, managerAssignments: { with: { manager: { columns: { id: true, name: true } } } } } } }
  })
  return rows.filter(row => actor.roles.includes('administrator') || row.apartment.managerAssignments.some(item => item.userId === actor.id)).map(row => ({
    id: row.id, apartmentId: row.apartmentId, apartmentName: row.apartment.name, hotelName: row.apartment.hotel.name,
    url: row.url, enabled: row.enabled, lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null, lastError: row.lastError
  }))
}

export async function configureIcalFeed(actor: Actor, apartmentId: string, input: unknown) {
  requireRole(actor, 'administrator', 'manager')
  if (!(await canManageApartment(actor, apartmentId))) throw createError({ statusCode: 403, statusMessage: 'Нет доступа к апартаменту' })
  const data = feedInput.parse(input)
  const apartment = await db.query.apartments.findFirst({ where: and(eq(apartments.id, apartmentId), eq(apartments.organizationId, actor.organizationId)) })
  if (!apartment) throw createError({ statusCode: 404, statusMessage: 'Апартамент не найден' })
  if (!data.url) return disconnectIcalFeed(actor, apartmentId, data.deleteImportedStays ?? false)

  const feed = await db.transaction(async tx => {
    await lockBookingApartment(tx, actor.organizationId, apartmentId)
    const where = and(eq(icalFeeds.apartmentId, apartmentId), eq(icalFeeds.organizationId, actor.organizationId))
    const existing = await tx.query.icalFeeds.findFirst({ where, columns: { id: true } })
    const values = { url: data.url, enabled: true, lastError: '', updatedAt: new Date() }
    const [saved] = existing
      ? await tx.update(icalFeeds).set(values).where(where).returning({ id: icalFeeds.id })
      : await tx.insert(icalFeeds).values({ organizationId: actor.organizationId, apartmentId, createdById: actor.id, ...values }).returning({ id: icalFeeds.id })
    return saved
  })
  if (feed) await syncIcalFeed(feed.id)
  return { ok: true }
}

async function disconnectIcalFeed(actor: Actor, apartmentId: string, deleteImportedStays: boolean) {
  const { organizationId } = actor
  const deletedStays = await db.transaction(async tx => {
    await lockBookingApartment(tx, organizationId, apartmentId)
    const now = new Date()
    const [feed] = await tx.update(icalFeeds)
      .set({ enabled: false, lastError: '', updatedAt: now })
      .where(and(eq(icalFeeds.organizationId, organizationId), eq(icalFeeds.apartmentId, apartmentId)))
      .returning({ id: icalFeeds.id })
    if (!feed || !deleteImportedStays) return []

    const linkedStays = and(eq(stays.organizationId, organizationId), eq(stays.apartmentId, apartmentId), eq(stays.source, 'ical'))
    // Merging an import into a manual booking keeps the original author.
    await tx.update(stays)
      .set({
        source: 'manual', icalFeedId: null, icalUid: null, icalSummary: null, icalMissingCount: 0,
        icalRemoteCheckInOn: null, icalRemoteCheckOutOn: null, icalLocallyEdited: false, icalDateConflict: false, updatedAt: now
      })
      .where(and(linkedStays, eq(stays.icalFeedId, feed.id), isNotNull(stays.createdById)))

    const importedStays = await tx.select({ id: stays.id }).from(stays)
      .where(and(linkedStays, isNull(stays.createdById), or(eq(stays.icalFeedId, feed.id), isNull(stays.icalFeedId))))
      .for('update')
    if (!importedStays.length) return []

    const stayIds = importedStays.map(stay => stay.id)
    await tx.update(cleanings).set({ stayId: null, updatedAt: now })
      .where(and(eq(cleanings.organizationId, organizationId), inArray(cleanings.stayId, stayIds)))
    await tx.update(tasks).set({ status: 'canceled', updatedAt: now }).where(and(
      eq(tasks.organizationId, organizationId),
      inArray(tasks.status, ['open', 'in_progress']),
      inArray(tasks.id, tx.select({ id: cashTaskDetails.taskId }).from(cashTaskDetails).where(and(
        eq(cashTaskDetails.organizationId, organizationId), inArray(cashTaskDetails.stayId, stayIds), isNull(cashTaskDetails.collectedAt)
      )))
    ))
    await tx.delete(financialEntries).where(and(
      eq(financialEntries.organizationId, organizationId),
      eq(financialEntries.sourceType, 'stay_service'),
      inArray(financialEntries.sourceId, tx.select({ id: stayServices.id }).from(stayServices).where(inArray(stayServices.stayId, stayIds)))
    ))
    const deleted = await tx.delete(stays).where(and(eq(stays.organizationId, organizationId), inArray(stays.id, stayIds)))
      .returning({ checkInOn: stays.checkInOn, checkOutOn: stays.checkOutOn })
    await tx.insert(auditLogs).values({
      organizationId, actorId: actor.id, action: 'ical_feed.imports_deleted', entityType: 'ical_feed', entityId: feed.id,
      payload: { apartmentId, deletedStayCount: deleted.length }
    })
    return deleted
  })
  if (deletedStays.length) {
    await refreshAutomaticCleaningUrgency(organizationId, apartmentId, deletedStays.flatMap(stay => [stay.checkInOn, stay.checkOutOn]))
    await reconcileCleaningGuestPreparation(actor, apartmentId)
  }
  return { ok: true, deletedStayCount: deletedStays.length }
}

async function lockCurrentIcalFeed(tx: Connection, feed: typeof icalFeeds.$inferSelect) {
  const [current] = await tx.select({ url: icalFeeds.url, updatedAt: icalFeeds.updatedAt }).from(icalFeeds).where(and(
    eq(icalFeeds.id, feed.id), eq(icalFeeds.organizationId, feed.organizationId), eq(icalFeeds.enabled, true)
  )).for('update')
  return current?.url === feed.url && current.updatedAt.getTime() === feed.updatedAt.getTime()
}

async function reportConflict(conflictId: string, connection: typeof db | Connection = db) {
  const conflict = await connection.query.icalConflicts.findFirst({ where: eq(icalConflicts.id, conflictId), with: { apartment: { with: { managerAssignments: { columns: { userId: true } } } } } })
  if (!conflict) return
  const ids = conflict.apartment.managerAssignments.map(assignment => assignment.userId)
  await notifyUsers({ organizationId: conflict.organizationId, userIds: ids, type: 'stay_conflict', eventKey: 'booking_conflict', title: 'Конфликт бронирований', body: { ru: `${conflict.apartment.name} · выберите, какое бронирование оставить`, en: `${conflict.apartment.name} · choose which booking to keep`, he: `${conflict.apartment.name} · בחרו איזו הזמנה לשמור` }, href: `/calendar?icalConflict=${conflict.id}` })
}

async function recordConflicts(importedStayId: string, organizationId: string, apartmentId: string, connection: typeof db | Connection = db) {
  const imported = await connection.query.stays.findFirst({ where: and(eq(stays.id, importedStayId), eq(stays.organizationId, organizationId)) })
  if (!imported) return
  const overlaps = await connection.query.stays.findMany({ where: and(
    eq(stays.organizationId, organizationId), eq(stays.apartmentId, apartmentId), eq(stays.state, 'active'), ne(stays.id, importedStayId),
    lt(stays.checkInOn, imported.checkOutOn), gt(stays.checkOutOn, imported.checkInOn)
  ) })
  for (const existing of overlaps) {
    const [created] = await connection.insert(icalConflicts).values({ organizationId, apartmentId, importedStayId, existingStayId: existing.id }).onConflictDoNothing().returning()
    if (created) await reportConflict(created.id, connection)
  }
}

export async function syncIcalFeed(feedId: string) {
  if (runningFeeds.has(feedId)) return { skipped: true }
  runningFeeds.add(feedId)
  try {
    const feed = await db.query.icalFeeds.findFirst({ where: and(eq(icalFeeds.id, feedId), eq(icalFeeds.enabled, true)) })
    if (!feed || !(await isClientActive(feed.organizationId))) return { skipped: true }
    try {
      const events = await fetchIcal(feed.url)
      return await db.transaction(async connection => {
        // Block/unblock uses an UPDATE lock on this row. No sync write can
        // commit after a block, even if the feed was fetched before it.
        const [client] = await connection.select().from(organizations).where(eq(organizations.id, feed.organizationId)).for('share')
        if (client?.status !== 'active'
          || !(await lockBookingApartment(connection, feed.organizationId, feed.apartmentId))
          || !(await lockCurrentIcalFeed(connection, feed))) return { skipped: true }
        const incoming = new Map(events.map(event => [event.uid, event]))
        const existingRows = await connection.query.stays.findMany({ where: and(eq(stays.organizationId, feed.organizationId), eq(stays.apartmentId, feed.apartmentId), eq(stays.icalFeedId, feed.id), isNotNull(stays.icalUid)) })
        const staysByUid = new Map(existingRows.map(stay => [stay.icalUid, stay]))
        const ignoredRows = await connection.select({ uid: icalIgnoredEvents.uid }).from(icalIgnoredEvents)
          .where(and(eq(icalIgnoredEvents.organizationId, feed.organizationId), eq(icalIgnoredEvents.feedId, feed.id)))
        const ignoredUids = new Set(ignoredRows.map(row => row.uid))
        for (const event of events) {
          if (ignoredUids.has(event.uid)) continue
          const existing = staysByUid.get(event.uid)
          const remote = { icalRemoteCheckInOn: event.checkInOn, icalRemoteCheckOutOn: event.checkOutOn }
          if (existing) {
            const datesChanged = existing.checkInOn !== event.checkInOn || existing.checkOutOn !== event.checkOutOn
            const remoteChanged = (existing.icalRemoteCheckInOn ?? existing.checkInOn) !== event.checkInOn
              || (existing.icalRemoteCheckOutOn ?? existing.checkOutOn) !== event.checkOutOn
            const protectLocalDates = existing.icalLocallyEdited && existing.state === 'active'
            const icalDateConflict = protectLocalDates && datesChanged && (remoteChanged || existing.icalDateConflict)
            const state = remoteChanged && existing.state === 'hidden' ? 'active' : existing.state
            await connection.update(stays).set({
              ...remote, icalSummary: event.summary, icalMissingCount: 0, icalDateConflict, state, updatedAt: new Date(),
              ...(!protectLocalDates ? { checkInOn: event.checkInOn, checkOutOn: event.checkOutOn } : {})
            }).where(and(eq(stays.id, existing.id), eq(stays.organizationId, feed.organizationId)))
            if (!protectLocalDates && state === 'active' && (datesChanged || existing.state === 'hidden')) {
              await recordConflicts(existing.id, feed.organizationId, feed.apartmentId, connection)
            }
          } else {
            const [created] = await connection.insert(stays).values({ ...remote, organizationId: feed.organizationId, apartmentId: feed.apartmentId, checkInOn: event.checkInOn, checkOutOn: event.checkOutOn, adultCount: null, childCount: null, guestName: '', guestPhone: '', guestComment: '', cashAmountEur: null, createdById: null, source: 'ical', state: 'active', icalFeedId: feed.id, icalUid: event.uid, icalSummary: event.summary }).onConflictDoNothing().returning()
            if (created) await recordConflicts(created.id, feed.organizationId, feed.apartmentId, connection)
          }
        }
        for (const row of existingRows) {
          if (row.state !== 'active' || incoming.has(row.icalUid ?? '')) continue
          const missing = row.icalMissingCount + 1
          await connection.update(stays).set({ icalMissingCount: missing, ...(missing >= 2 ? { state: 'canceled' as const, icalDateConflict: false } : {}), updatedAt: new Date() })
            .where(and(eq(stays.id, row.id), eq(stays.organizationId, feed.organizationId)))
          if (missing >= 2) await cancelUnstartedCleaning(row.id, feed.organizationId, connection)
        }
        await connection.update(icalFeeds).set({ lastSyncedAt: new Date(), lastError: '', updatedAt: new Date() }).where(eq(icalFeeds.id, feed.id))
        return { ok: true, eventCount: events.length }
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось загрузить календарь'
      return db.transaction(async tx => {
        const [client] = await tx.select().from(organizations).where(eq(organizations.id, feed.organizationId)).for('share')
        if (client?.status !== 'active' || !(await lockCurrentIcalFeed(tx, feed))) return { skipped: true }
        await tx.update(icalFeeds).set({ lastError: message.slice(0, 300), updatedAt: new Date() }).where(eq(icalFeeds.id, feed.id))
        return { ok: false, error: message }
      })
    }
  } finally {
    runningFeeds.delete(feedId)
  }
}

async function cancelUnstartedCleaning(stayId: string, organizationId: string, connection: typeof db | Connection = db) {
  const cleaning = await connection.query.cleanings.findFirst({ where: and(eq(cleanings.stayId, stayId), eq(cleanings.organizationId, organizationId), inArray(cleanings.status, ['unassigned', 'assigned'])) })
  if (!cleaning) { await notifyCleaningHistoryIfStarted(stayId, organizationId, connection); return }
  const [assignmentRows, ownerRows] = await Promise.all([
    connection.select({ userId: cleaningAssignments.cleanerId }).from(cleaningAssignments).where(eq(cleaningAssignments.cleaningId, cleaning.id)),
    connection.select({ userId: apartmentManagers.userId }).from(apartmentManagers).where(and(eq(apartmentManagers.organizationId, organizationId), eq(apartmentManagers.apartmentId, cleaning.apartmentId)))
  ])
  await connection.transaction(async tx => {
    await tx.update(cleanings).set({ status: 'canceled', updatedAt: new Date() }).where(eq(cleanings.id, cleaning.id))
    await tx.delete(cleaningAssignments).where(eq(cleaningAssignments.cleaningId, cleaning.id))
    await tx.update(tasks).set({ status: 'canceled', updatedAt: new Date() }).where(and(eq(tasks.organizationId, organizationId), eq(tasks.status, 'open'), inArray(tasks.id, connection.select({ taskId: cashTaskDetails.taskId }).from(cashTaskDetails).where(eq(cashTaskDetails.cleaningId, cleaning.id)))))
  })
  await notifyUsers({ organizationId, userIds: [...assignmentRows.map(row => row.userId), ...ownerRows.map(row => row.userId), ...await administratorsForOrganization(organizationId)], type: 'stay_conflict', eventKey: 'cleaning_canceled', title: 'Уборка отменена', body: {"ru": "Бронирование больше не входит в календарь Booking.com", "en": "The booking is no longer in the Booking.com calendar", "he": "ההזמנה אינה מופיעה עוד ביומן Booking.com"}, href: '/work' })
}

async function notifyCleaningHistoryIfStarted(stayId: string, organizationId: string, connection: typeof db | Connection = db) {
  const cleaning = await connection.query.cleanings.findFirst({ where: and(eq(cleanings.stayId, stayId), eq(cleanings.organizationId, organizationId), inArray(cleanings.status, ['in_progress', 'completed'])) })
  if (!cleaning) return
  const adminIds = await administratorsForOrganization(organizationId)
  await notifyUsers({ organizationId, userIds: adminIds, type: 'stay_conflict', eventKey: 'booking_conflict', title: 'Проверьте уборку после отмены бронирования', body: {"ru": "Уборка уже начата или завершена; её история сохранена без изменений", "en": "Cleaning has already started or finished; its history was preserved", "he": "הניקיון כבר התחיל או הסתיים; ההיסטוריה נשמרה ללא שינוי"}, href: '/work' })
}

export async function syncAllIcalFeeds() {
  const feeds = await db.select({ id: icalFeeds.id }).from(icalFeeds).innerJoin(organizations, eq(organizations.id, icalFeeds.organizationId)).where(and(eq(icalFeeds.enabled, true), eq(organizations.status, 'active')))
  for (const feed of feeds) await syncIcalFeed(feed.id)
}

export async function syncApartmentIcal(actor: Actor, apartmentId: string) {
  requireRole(actor, 'administrator', 'manager')
  if (!(await canManageApartment(actor, apartmentId))) throw createError({ statusCode: 403, statusMessage: 'Нет доступа к апартаменту' })
  const feed = await db.query.icalFeeds.findFirst({ where: and(eq(icalFeeds.apartmentId, apartmentId), eq(icalFeeds.organizationId, actor.organizationId)) })
  if (!feed) throw createError({ statusCode: 404, statusMessage: 'Календарь не подключён' })
  return syncIcalFeed(feed.id)
}

export async function updateIcalGuestCount(actor: Actor, stayId: string, input: unknown) {
  requireRole(actor, 'administrator', 'manager')
  const data = guestCountInput.parse(input)
  const where = and(eq(stays.id, stayId), eq(stays.organizationId, actor.organizationId), eq(stays.source, 'ical'), eq(stays.state, 'active'))
  const stay = await db.query.stays.findFirst({ where, columns: { apartmentId: true } })
  if (!stay) throw createError({ statusCode: 404, statusMessage: 'Импортированное бронирование не найдено' })
  if (!(await canManageApartment(actor, stay.apartmentId))) throw createError({ statusCode: 403, statusMessage: 'Нет доступа к апартаменту' })
  await db.transaction(async tx => {
    await lockBookingApartment(tx, actor.organizationId, stay.apartmentId)
    const current = await tx.query.stays.findFirst({ where, columns: { adultCount: true, childCount: true } })
    if (!current) throw createError({ statusCode: 404, statusMessage: 'Импортированное бронирование не найдено' })
    if (current.adultCount === data.adultCount && current.childCount === data.childCount) return
    await tx.update(stays).set({ ...data, icalLocallyEdited: true, updatedAt: new Date() }).where(where)
  })
  await reconcileCleaningGuestPreparation(actor, stay.apartmentId)
  await writeAuditLog({ organizationId: actor.organizationId, actorId: actor.id, action: 'ical_stay.guests_updated', entityType: 'stay', entityId: stayId, payload: data })
  return { ok: true }
}

type ConflictStay = Pick<typeof stays.$inferSelect, 'apartmentId' | 'state' | 'checkInOn' | 'checkOutOn'>

function isCurrentIcalConflict(apartmentId: string, imported: ConflictStay & { icalFeed: { enabled: boolean } | null }, existing: ConflictStay) {
  return imported.icalFeed?.enabled === true && imported.state === 'active' && existing.state === 'active'
    && imported.apartmentId === apartmentId && existing.apartmentId === apartmentId
    && imported.checkInOn < existing.checkOutOn && existing.checkInOn < imported.checkOutOn
}

export async function currentIcalOverlaps(actor: Actor) {
  requireRole(actor, 'administrator', 'manager')
  const isAdministrator = actor.roles.includes('administrator')
  const conflicts = await db.query.icalConflicts.findMany({
    where: and(eq(icalConflicts.organizationId, actor.organizationId), inArray(icalConflicts.status, isAdministrator ? ['open', 'needs_admin'] : ['open'])),
    with: {
      apartment: { with: { hotel: { columns: { name: true } }, managerAssignments: { columns: { userId: true } } } },
      importedStay: { columns: { guestId: false }, with: { icalFeed: { columns: { enabled: true } } } },
      existingStay: { columns: { guestId: false } }
    },
    orderBy: (table, { desc }) => [desc(table.createdAt)]
  })
  return conflicts.filter(conflict =>
    isCurrentIcalConflict(conflict.apartmentId, conflict.importedStay, conflict.existingStay)
    && (isAdministrator || conflict.apartment.managerAssignments.some(item => item.userId === actor.id))
  )
}

export async function listIcalConflicts(actor: Actor) {
  const visibleConflicts = await currentIcalOverlaps(actor)
  return Promise.all(visibleConflicts.map(async ({ id, status, apartmentId, apartment, importedStay, existingStay }) => {
    const { icalFeed: _feed, ...imported } = importedStay
    return {
      id, status, apartmentId, apartmentName: apartment.name, hotelName: apartment.hotel.name,
      importedStay: { ...imported, cleaning: await conflictCleaningSummary(imported.id) },
      existingStay: { ...existingStay, cleaning: await conflictCleaningSummary(existingStay.id) }
    }
  }))
}

async function conflictCleaningSummary(stayId: string) {
  const cleaning = await db.query.cleanings.findFirst({ where: eq(cleanings.stayId, stayId), with: { assignments: { with: { cleaner: { columns: { id: true, name: true } } } } } })
  if (!cleaning) return null
  const [problems, attachmentRows, inventoryReports, cash, financial, movements] = await Promise.all([
    db.select({ id: cleaningProblems.id, description: cleaningProblems.description, resolvedAt: cleaningProblems.resolvedAt }).from(cleaningProblems).where(eq(cleaningProblems.cleaningId, cleaning.id)),
    db.select({ id: attachments.id, fileName: attachments.fileName }).from(attachments).where(and(eq(attachments.entityType, 'cleaning'), eq(attachments.entityId, cleaning.id))),
    db.select({ name: consumables.name, usedQuantity: cleaningInventoryReports.usedQuantity }).from(cleaningInventoryReports).innerJoin(consumables, eq(cleaningInventoryReports.consumableId, consumables.id)).where(eq(cleaningInventoryReports.cleaningId, cleaning.id)),
    db.query.cashTaskDetails.findFirst({ where: eq(cashTaskDetails.cleaningId, cleaning.id), columns: { expectedAmountEur: true, collectedAmountEur: true, receivedAmountEur: true, receivedAt: true }, with: { task: { columns: { id: true, title: true, status: true } } } }),
    db.select({ type: financialEntries.type, amountEur: financialEntries.amountEur, occurredOn: financialEntries.occurredOn, description: financialEntries.description }).from(financialEntries).where(and(eq(financialEntries.sourceType, 'cleaning'), eq(financialEntries.sourceId, cleaning.id))),
    db.select({ type: inventoryMovements.type, quantity: inventoryMovements.quantity }).from(inventoryMovements).where(and(eq(inventoryMovements.sourceType, 'cleaning'), eq(inventoryMovements.sourceId, cleaning.id)))
  ])
  return { id: cleaning.id, status: cleaning.status, scheduledOn: cleaning.scheduledOn, cleaners: cleaning.assignments.map(assignment => assignment.cleaner.name), problems, attachments: attachmentRows.map(row => row.fileName), inventoryReports, cashTask: cash ? { ...cash.task, expectedAmountEur: cash.expectedAmountEur, collectedAmountEur: cash.collectedAmountEur, receivedAmountEur: cash.receivedAmountEur, receivedAt: cash.receivedAt } : null, financial, inventoryMovements: movements }
}

async function conflictHasSettledMoney(tx: Connection, organizationId: string, stayId: string) {
  const cleaning = await tx.query.cleanings.findFirst({ where: and(eq(cleanings.organizationId, organizationId), eq(cleanings.stayId, stayId)) })
  if (!cleaning) return false
  const [cash, financial] = await Promise.all([
    tx.query.cashTaskDetails.findFirst({ where: and(eq(cashTaskDetails.organizationId, organizationId), eq(cashTaskDetails.cleaningId, cleaning.id)) }),
    tx.query.financialEntries.findFirst({ where: and(eq(financialEntries.organizationId, organizationId), eq(financialEntries.sourceType, 'cleaning'), eq(financialEntries.sourceId, cleaning.id)) })
  ])
  return Boolean(cash?.receivedAt || financial)
}

export async function resolveIcalConflict(actor: Actor, conflictId: string, input: unknown) {
  requireRole(actor, 'administrator', 'manager')
  const { organizationId } = actor
  const data = decisionInput.parse(input)
  const criteria = and(eq(icalConflicts.id, conflictId), eq(icalConflicts.organizationId, organizationId))
  const target = await db.query.icalConflicts.findFirst({ where: criteria, columns: { apartmentId: true } })
  if (!target) throw createError({ statusCode: 404, statusMessage: 'Конфликт не найден' })
  if (!(await canManageApartment(actor, target.apartmentId))) throw createError({ statusCode: 403, statusMessage: 'Нет доступа к апартаменту' })

  const outcome = await db.transaction(async tx => {
    await lockBookingApartment(tx, organizationId, target.apartmentId)
    const conflict = await tx.query.icalConflicts.findFirst({
      where: criteria, with: { importedStay: { with: { icalFeed: { columns: { enabled: true } } } }, existingStay: true }
    })
    if (!conflict || !['open', 'needs_admin'].includes(conflict.status)) throw createError({ statusCode: 404, statusMessage: 'Конфликт не найден' })
    const { importedStay: imported, existingStay: existing } = conflict
    if (!isCurrentIcalConflict(conflict.apartmentId, imported, existing)) throw createError({ statusCode: 409, statusMessage: 'Пересечение больше не актуально, обновите календарь' })
    const now = new Date()
    const resolved = { status: 'resolved', decision: data.decision, resolvedById: actor.id, resolvedAt: now, updatedAt: now }
    if (data.decision === 'keep_aparts' || data.decision === 'different') {
      const keepLocal = data.decision === 'keep_aparts'
      await tx.update(stays).set({ state: keepLocal ? 'hidden' : 'superseded', icalDateConflict: false, updatedAt: now })
        .where(and(eq(stays.organizationId, organizationId), eq(stays.id, keepLocal ? imported.id : existing.id)))
      await tx.update(icalConflicts).set(resolved).where(criteria)
      return { kind: 'closed' as const, cancelStayId: keepLocal ? null : existing.id }
    }

    const [importedCleaning, existingCleaning, existingSettled, importedSettled] = await Promise.all([
      tx.query.cleanings.findFirst({ where: and(eq(cleanings.organizationId, organizationId), eq(cleanings.stayId, imported.id)) }),
      tx.query.cleanings.findFirst({ where: and(eq(cleanings.organizationId, organizationId), eq(cleanings.stayId, existing.id)) }),
      conflictHasSettledMoney(tx, organizationId, existing.id),
      conflictHasSettledMoney(tx, organizationId, imported.id)
    ])
    if ((importedCleaning && existingCleaning || existingSettled || importedSettled) && !actor.roles.includes('administrator')) {
      await tx.update(icalConflicts).set({ status: 'needs_admin', updatedAt: now }).where(criteria)
      return { kind: 'needs_admin' as const }
    }
    if (importedCleaning && existingCleaning && data.targetCleaningId !== importedCleaning.id && data.targetCleaningId !== existingCleaning.id) {
      throw createError({ statusCode: 400, statusMessage: 'Администратору нужно выбрать уборку для привязки' })
    }
    const targetCleaning = data.targetCleaningId ? (data.targetCleaningId === importedCleaning?.id ? importedCleaning : existingCleaning) : importedCleaning ?? existingCleaning
    const oldStayId = targetCleaning?.stayId
    const { checkInOn, checkOutOn } = imported
    await tx.update(stays).set({ state: 'superseded', icalFeedId: null, icalUid: null, icalDateConflict: false, updatedAt: now })
      .where(and(eq(stays.organizationId, organizationId), eq(stays.id, imported.id)))
    await tx.update(stays).set({
      checkInOn, checkOutOn, source: 'ical', icalFeedId: imported.icalFeedId, icalUid: imported.icalUid, icalSummary: imported.icalSummary,
      icalRemoteCheckInOn: imported.icalRemoteCheckInOn, icalRemoteCheckOutOn: imported.icalRemoteCheckOutOn,
      icalLocallyEdited: imported.icalLocallyEdited, icalDateConflict: imported.icalDateConflict, icalMissingCount: imported.icalMissingCount,
      updatedAt: now
    }).where(and(eq(stays.organizationId, organizationId), eq(stays.id, existing.id)))
    await tx.update(icalConflicts).set(resolved).where(criteria)
    if (importedCleaning && existingCleaning && targetCleaning) {
      const other = targetCleaning.id === importedCleaning.id ? existingCleaning : importedCleaning
      await tx.update(cleanings).set({ stayId: null, updatedAt: new Date() }).where(eq(cleanings.id, other.id))
    }
    if (targetCleaning) {
      const scheduledOn = ['completed', 'in_progress', 'canceled'].includes(targetCleaning.status) ? targetCleaning.scheduledOn : checkOutOn
      await tx.update(cleanings).set({ ...(oldStayId !== existing.id ? { stayId: existing.id } : {}), scheduledOn, updatedAt: new Date() }).where(eq(cleanings.id, targetCleaning.id))
      if (oldStayId !== existing.id) await tx.update(cashTaskDetails).set({ stayId: existing.id, updatedAt: new Date() }).where(eq(cashTaskDetails.cleaningId, targetCleaning.id))
      if (['open', 'in_progress'].includes(targetCleaning.status)) await tx.update(tasks).set({ dueOn: scheduledOn, updatedAt: new Date() }).where(and(eq(tasks.organizationId, actor.organizationId), inArray(tasks.status, ['open', 'in_progress']), inArray(tasks.id, tx.select({ taskId: cashTaskDetails.taskId }).from(cashTaskDetails).where(eq(cashTaskDetails.cleaningId, targetCleaning.id)))))
      if (scheduledOn !== targetCleaning.scheduledOn) {
        const assignments = await tx.select().from(cleaningAssignments).where(eq(cleaningAssignments.cleaningId, targetCleaning.id))
        for (const assignment of assignments) {
          const occupied = await tx.select({ routePosition: cleaningAssignments.routePosition }).from(cleaningAssignments).innerJoin(cleanings, eq(cleaningAssignments.cleaningId, cleanings.id)).where(and(eq(cleaningAssignments.cleanerId, assignment.cleanerId), eq(cleanings.scheduledOn, scheduledOn), ne(cleaningAssignments.cleaningId, targetCleaning.id)))
          const routePosition = occupied.reduce((max, row) => Math.max(max, row.routePosition), -1) + 1
          await tx.update(cleaningAssignments).set({ routePosition }).where(and(eq(cleaningAssignments.cleaningId, targetCleaning.id), eq(cleaningAssignments.cleanerId, assignment.cleanerId)))
        }
      }
      if (oldStayId) await tx.update(cleanings).set({ stayId: null, updatedAt: new Date() }).where(and(eq(cleanings.stayId, oldStayId), ne(cleanings.id, targetCleaning.id)))
    }
    await tx.update(icalConflicts).set({ importedStayId: existing.id, updatedAt: new Date() }).where(and(eq(icalConflicts.organizationId, organizationId), eq(icalConflicts.importedStayId, imported.id), eq(icalConflicts.status, 'open'), ne(icalConflicts.id, conflict.id)))
    return { kind: 'merged' as const, targetCleaning, oldStayId, existingStayId: existing.id }
  })

  if (outcome.kind === 'needs_admin') {
    await notifyUsers({ organizationId, userIds: await administratorsForOrganization(organizationId), type: 'stay_conflict', eventKey: 'booking_conflict', title: 'Нужно разобрать конфликт бронирований', body: {"ru": "В конфликте есть связанные уборки или завершённые финансовые операции", "en": "The conflict includes linked cleanings or completed financial transactions", "he": "ההתנגשות כוללת ניקיונות מקושרים או פעולות כספיות שהושלמו"}, href: `/calendar?icalConflict=${conflictId}` })
    return { ok: true, needsAdmin: true }
  }
  if (outcome.kind === 'closed' && outcome.cancelStayId) await cancelUnstartedCleaning(outcome.cancelStayId, organizationId)
  if (outcome.kind === 'merged') {
    if (outcome.targetCleaning) {
      await publishCleaningChangeForId(actor, outcome.targetCleaning.id, 'updated')
      if (outcome.oldStayId) await syncCashTasksForStay(actor, outcome.oldStayId)
      await syncCashTasksForStay(actor, outcome.existingStayId)
    }
    await reconcileCleaningGuestPreparation(actor, target.apartmentId)
  }
  await writeAuditLog({ organizationId, actorId: actor.id, action: 'ical_conflict.resolved', entityType: 'ical_conflict', entityId: conflictId, payload: { decision: data.decision, targetCleaningId: outcome.kind === 'merged' ? outcome.targetCleaning?.id ?? null : null } })
  return { ok: true }
}
