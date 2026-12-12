import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import * as tables from '../server/infrastructure/database/schema'
import { createError } from 'h3'
import type { Actor } from '../server/infrastructure/auth/actor'
import type { parseIcal } from '../server/modules/calendar-import/ical'

const { fetchIcal } = vi.hoisted(() => ({ fetchIcal: vi.fn() }))
vi.mock('../server/modules/calendar-import/ical', () => ({ fetchIcal }))

const url = process.env.ICAL_TEST_DATABASE_URL
let connection: typeof import('../server/infrastructure/database/client').sql
let db: typeof import('../server/infrastructure/database/client').db
let calendar: typeof import('../server/modules/calendar-import/ical.service')

describe.skipIf(!url)('Booking.com sync and manual changes in PostgreSQL', () => {
  afterAll(async () => {
    await connection?.end()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  beforeAll(async () => {
    if (new URL(url!).pathname !== '/aparts_ical_test') throw new Error('Use only a disposable aparts_ical_test database')
    vi.stubEnv('CRM_BRAND', 'aparts')
    vi.stubEnv('DATABASE_URL', url!)
    vi.stubGlobal('createError', createError)
    vi.stubGlobal('useRuntimeConfig', () => ({}))
    const database = await import('../server/infrastructure/database/client')
    connection = database.sql
    db = database.db
    await migrate(db, { migrationsFolder: 'server/infrastructure/database/migrations' })
    calendar = await import('../server/modules/calendar-import/ical.service')
  }, 30000)

  async function fixture() {
    const [organization] = await db.insert(tables.organizations).values({ name: 'Booking.com test' }).returning()
    const organizationId = organization!.id
    const [user] = await db.insert(tables.users).values({
      organizationId, name: 'Admin', email: `${crypto.randomUUID()}@example.test`,
      passwordHash: 'unused', status: 'active', roles: ['administrator']
    }).returning()
    const actor: Actor = { id: user!.id, organizationId, email: user!.email, name: user!.name, roles: ['administrator'], locale: 'ru' }
    const [hotel] = await db.insert(tables.hotels).values({ organizationId, name: 'Hotel', address: '', latitude: '0', longitude: '0' }).returning()
    const [type] = await db.insert(tables.apartmentTypes).values({ organizationId, name: 'Type', ownerTotalEur: 0, cleanerPoolEur: 0, laundryEur: 0, serviceEur: 0 }).returning()
    const [apartment, otherApartment] = await db.insert(tables.apartments).values(['A', 'B'].map(name => ({
      organizationId, hotelId: hotel!.id, apartmentTypeId: type!.id, name, capacity: 2, rooms: 1, checkInTime: '14:00', checkOutTime: '12:00'
    }))).returning()
    const [feed, otherFeed] = await db.insert(tables.icalFeeds).values([apartment!, otherApartment!].map(unit => ({
      organizationId, apartmentId: unit.id, url: 'https://example.test/calendar.ics'
    }))).returning()

    return { organizationId, actor, apartment: apartment!, otherApartment: otherApartment!, feed: feed!, otherFeed: otherFeed! }
  }

  async function startDownload(feedId: string) {
    let finish!: (events: ReturnType<typeof parseIcal>) => void
    const downloading = new Promise<void>(started => {
      fetchIcal.mockImplementationOnce(() => new Promise(resolve => {
        finish = resolve
        started()
      }))
    })
    const sync = calendar.syncIcalFeed(feedId)
    await Promise.race([
      downloading,
      sync.then(() => { throw new Error('Sync ended before downloading the feed') })
    ])
    return { sync, finish }
  }

  it('keeps visits by default and removes only imports on request, even during a sync', async () => {
    const { configureIcalFeed, syncIcalFeed } = calendar
    const { organizationId, actor, apartment, otherApartment, feed, otherFeed } = await fixture()
    const dates = { organizationId, apartmentId: apartment.id, checkInOn: '2027-12-10', checkOutOn: '2027-12-15' }
    const [imported, manual, merged, otherImport] = await db.insert(tables.stays).values([
      { ...dates, source: 'ical', icalFeedId: feed.id, icalUid: 'imported' },
      { ...dates, createdById: actor.id, adultCount: 1, childCount: 0 },
      { ...dates, source: 'ical', icalFeedId: feed.id, icalUid: 'merged', createdById: actor.id, adultCount: 1, childCount: 0 },
      { ...dates, apartmentId: otherApartment.id, source: 'ical', icalFeedId: otherFeed.id, icalUid: 'other-import' }
    ]).returning()
    const [cleaning] = await db.insert(tables.cleanings).values({
      organizationId, apartmentId: apartment.id, stayId: imported!.id, scheduledOn: dates.checkOutOn,
      tariffSnapshot: { ownerTotalEur: 0, cleanerPoolEur: 0, laundryEur: 0, serviceEur: 0 }
    }).returning()
    await db.insert(tables.icalConflicts).values({
      organizationId, apartmentId: apartment.id, importedStayId: imported!.id, existingStayId: manual!.id
    })

    await configureIcalFeed(actor, apartment.id, { url: '' })
    expect(await db.query.icalFeeds.findFirst({ where: eq(tables.icalFeeds.id, feed.id) })).toMatchObject({ enabled: false })
    expect(await db.query.stays.findFirst({ where: eq(tables.stays.id, imported!.id) })).toBeDefined()

    await db.update(tables.icalFeeds).set({ enabled: true }).where(eq(tables.icalFeeds.id, feed.id))
    const { sync, finish } = await startDownload(feed.id)
    const result = await configureIcalFeed(actor, apartment.id, { url: '', deleteImportedStays: true })
      .finally(() => finish([{ uid: 'imported', checkInOn: dates.checkInOn, checkOutOn: dates.checkOutOn, summary: '' }]))
    expect(result).toMatchObject({ deletedStayCount: 1 })
    await expect(sync).resolves.toMatchObject({ skipped: true })

    const remaining = await db.query.stays.findMany({ where: eq(tables.stays.organizationId, organizationId) })
    expect(new Set(remaining.map(stay => stay.id))).toEqual(new Set([manual!.id, merged!.id, otherImport!.id]))
    expect(remaining.find(stay => stay.id === merged!.id)).toMatchObject({ source: 'manual', icalFeedId: null })
    expect(await db.query.cleanings.findFirst({ where: eq(tables.cleanings.id, cleaning!.id) })).toMatchObject({ stayId: null })
    expect(await db.query.icalConflicts.findMany({ where: eq(tables.icalConflicts.organizationId, organizationId) })).toEqual([])
    await expect(configureIcalFeed(actor, apartment.id, { url: '', deleteImportedStays: true })).resolves.toMatchObject({ deletedStayCount: 0 })
  }, 30000)

  it('requires a decision for new remote dates, keeps the current booking on errors, and still cancels missing events', async () => {
    const { actor, organizationId, apartment, feed } = await fixture()
    const { updateStay } = await import('../server/modules/stay/stay.service')
    const { listIcalDateConflicts, resolveIcalDateConflict } = await import('../server/modules/calendar-import/ical-date-conflicts')
    const event = (checkInOn: string, checkOutOn: string, uid = 'editable') => ({ uid, checkInOn, checkOutOn, summary: 'Booking.com' })
    const sync = async (...events: ReturnType<typeof parseIcal>) => {
      fetchIcal.mockResolvedValueOnce(events)
      expect(await calendar.syncIcalFeed(feed.id)).toMatchObject({ ok: true })
    }
    const lookup = (uid = 'editable') => db.query.stays.findFirst({ where: and(eq(tables.stays.organizationId, organizationId), eq(tables.stays.icalUid, uid)) })
    const initial = event('2027-12-10', '2027-12-15')
    const unedited = event('2027-12-01', '2027-12-04', 'unedited')
    await sync(initial, unedited)
    const stayId = (await lookup())!.id
    const updatedUnedited = event('2027-12-02', '2027-12-04', 'unedited')
    const local = { checkInOn: '2027-12-11', checkOutOn: '2027-12-15' }
    await updateStay(actor, stayId, { apartmentId: apartment.id, ...local, adultCount: null, childCount: null, guestComment: 'Local note' })

    await sync(initial, updatedUnedited)
    expect(await lookup()).toMatchObject({ ...local, adultCount: null, childCount: null, guestComment: 'Local note' })
    expect(await lookup('unedited')).toMatchObject({ checkInOn: '2027-12-02' })
    expect(await listIcalDateConflicts(actor)).toEqual([])

    const changed = event('2027-12-12', '2027-12-16')
    await sync(changed, updatedUnedited)
    const [pending] = await listIcalDateConflicts(actor)
    expect(pending).toMatchObject({ id: stayId, apartmentName: 'A', hotelName: 'Hotel', local, remote: { checkInOn: '2027-12-12', checkOutOn: '2027-12-16' } })
    await resolveIcalDateConflict(actor, stayId, { ...pending, decision: 'keep_local_dates' })
    await sync(changed, updatedUnedited)
    expect(await listIcalDateConflicts(actor)).toEqual([])
    expect(await lookup()).toMatchObject(local)

    const later = event('2027-12-16', '2027-12-20')
    await sync(later, updatedUnedited)
    await expect(resolveIcalDateConflict(actor, stayId, { ...pending, decision: 'accept_booking_dates' }))
      .rejects.toMatchObject({ statusCode: 409, data: { code: 'ICAL_DATES_CHANGED' } })
    const [latest] = await listIcalDateConflicts(actor)
    const [blockingStay] = await db.insert(tables.stays).values({
      organizationId, apartmentId: apartment.id, checkInOn: '2027-12-17', checkOutOn: '2027-12-18', adultCount: 1, childCount: 0
    }).returning()
    await expect(resolveIcalDateConflict(actor, stayId, { ...latest, decision: 'accept_booking_dates' }))
      .rejects.toMatchObject({ statusCode: 409, data: { code: 'STAY_OVERLAP' } })
    expect(await lookup()).toMatchObject(local)
    expect(await listIcalDateConflicts(actor)).toHaveLength(1)
    await db.delete(tables.stays).where(eq(tables.stays.id, blockingStay!.id))
    await resolveIcalDateConflict(actor, stayId, { ...latest, decision: 'accept_booking_dates' })
    expect(await lookup()).toMatchObject({ checkInOn: later.checkInOn, checkOutOn: later.checkOutOn, guestComment: 'Local note' })

    await sync(event('2027-12-15', '2027-12-19'), updatedUnedited)
    expect(await listIcalDateConflicts(actor)).toHaveLength(1)
    await sync(updatedUnedited)
    expect(await lookup()).toMatchObject({ state: 'active' })
    await sync(updatedUnedited)
    expect(await lookup()).toMatchObject({ state: 'canceled' })
    expect(await listIcalDateConflicts(actor)).toEqual([])
  })

  it('deletes an owner’s future import with its cleaning and skips the UID in an in-flight sync', async () => {
    const { actor, organizationId, apartment, otherApartment, feed, otherFeed } = await fixture()
    const { deleteStay } = await import('../server/modules/stay/stay.service')
    const [manager] = await db.insert(tables.users).values({
      organizationId, name: 'Owner', email: `${crypto.randomUUID()}@example.test`, passwordHash: 'unused', status: 'active', roles: ['manager']
    }).returning()
    const owner: Actor = { ...actor, id: manager!.id, email: manager!.email, name: manager!.name, roles: ['manager'] }
    await db.insert(tables.apartmentManagers).values({ organizationId, apartmentId: apartment.id, userId: owner.id })
    const event = { uid: 'deletable', checkInOn: '2099-12-10', checkOutOn: '2099-12-15', summary: 'Booking.com' }
    const [imported, foreign, past] = await db.insert(tables.stays).values([
      { organizationId, apartmentId: apartment.id, source: 'ical', icalFeedId: feed.id, icalUid: event.uid, checkInOn: event.checkInOn, checkOutOn: event.checkOutOn },
      { organizationId, apartmentId: otherApartment.id, source: 'ical', icalFeedId: otherFeed.id, icalUid: event.uid, checkInOn: event.checkInOn, checkOutOn: event.checkOutOn },
      { organizationId, apartmentId: apartment.id, source: 'ical', icalFeedId: feed.id, icalUid: 'past', checkInOn: '2020-01-01', checkOutOn: '2020-01-02' }
    ]).returning()
    const [cleaning] = await db.insert(tables.cleanings).values({
      organizationId, apartmentId: apartment.id, stayId: imported!.id, scheduledOn: event.checkOutOn,
      tariffSnapshot: { ownerTotalEur: 0, cleanerPoolEur: 0, laundryEur: 0, serviceEur: 0 }
    }).returning()
    const [consumable] = await db.insert(tables.consumables).values({ organizationId, name: 'Soap', category: 'cleaning', unit: 'pcs' }).returning()
    const [movement] = await db.insert(tables.inventoryMovements).values({
      apartmentId: apartment.id, consumableId: consumable!.id, createdById: actor.id,
      type: 'usage', quantity: '2', totalCostEur: 3, sourceType: 'cleaning', sourceId: cleaning!.id
    }).returning()

    await expect(deleteStay(owner, foreign!.id)).rejects.toMatchObject({ statusCode: 403 })
    await expect(deleteStay(owner, past!.id)).rejects.toMatchObject({ statusCode: 403 })
    const { sync, finish } = await startDownload(feed.id)
    await expect(deleteStay(owner, imported!.id).finally(() => finish([{ ...event, checkOutOn: '2099-12-17' }])))
      .resolves.toEqual({ ok: true })
    expect(await db.query.cleanings.findFirst({ where: eq(tables.cleanings.id, cleaning!.id) })).toBeUndefined()
    expect(await db.query.inventoryMovements.findFirst({ where: eq(tables.inventoryMovements.id, movement!.id) })).toBeUndefined()
    expect(await db.query.inventoryLots.findMany({ where: eq(tables.inventoryLots.apartmentId, apartment.id) }))
      .toMatchObject([{ consumableId: consumable!.id, remainingQuantity: '2.000', unitCostEur: 1.5 }])

    expect(await sync).toMatchObject({ ok: true })
    expect(await db.query.stays.findMany({ where: and(eq(tables.stays.organizationId, organizationId), eq(tables.stays.icalUid, event.uid)) }))
      .toMatchObject([{ id: foreign!.id }])
  })

  it('keeps a pending date decision when an overlapping import is merged into an existing booking', async () => {
    const { actor, organizationId, apartment, feed } = await fixture()
    const { listIcalDateConflicts } = await import('../server/modules/calendar-import/ical-date-conflicts')
    const dates = { organizationId, apartmentId: apartment.id, checkInOn: '2027-12-10', checkOutOn: '2027-12-15' }
    const [imported, existing] = await db.insert(tables.stays).values([
      {
        ...dates, source: 'ical', icalFeedId: feed.id, icalUid: 'merged-date-change',
        icalLocallyEdited: true, icalDateConflict: true, icalRemoteCheckInOn: '2027-12-11', icalRemoteCheckOutOn: '2027-12-16'
      },
      { ...dates, createdById: actor.id, adultCount: 2, childCount: 0, guestName: 'Manual guest' }
    ]).returning()
    const [overlap] = await db.insert(tables.icalConflicts).values({
      organizationId, apartmentId: apartment.id, importedStayId: imported!.id, existingStayId: existing!.id
    }).returning()

    await calendar.resolveIcalConflict(actor, overlap!.id, { decision: 'same' })
    expect(await db.query.stays.findFirst({ where: eq(tables.stays.id, existing!.id) }))
      .toMatchObject({ source: 'ical', icalUid: 'merged-date-change', guestName: 'Manual guest' })
    expect(await listIcalDateConflicts(actor)).toMatchObject([
      { id: existing!.id, remote: { checkInOn: '2027-12-11', checkOutOn: '2027-12-16' } }
    ])
  })

  it('moves a manual booking with its service charges and invalidates the old iCal overlap', async () => {
    const { actor, organizationId, apartment, otherApartment, feed } = await fixture()
    const { createStay, updateStay } = await import('../server/modules/stay/stay.service')
    await db.insert(tables.apartmentManagers).values({ organizationId, apartmentId: apartment.id, userId: actor.id })
    const services = await db.insert(tables.specialServices).values([
      { organizationId, name: 'Arrival service', priceEur: 10, managerSharePercent: 0 },
      { organizationId, name: 'Departure service', priceEur: 20, managerSharePercent: 0 }
    ]).returning()
    const input = { apartmentId: apartment.id, checkInOn: '2027-12-10', checkOutOn: '2027-12-15', adultCount: 2, childCount: 0 }
    const stay = await createStay(actor, { ...input, serviceIds: [services[0]!.id] })
    const [imported, adjacent] = await db.insert(tables.stays).values([
      { ...input, organizationId, source: 'ical', icalFeedId: feed.id, icalUid: 'move-overlap', checkOutOn: '2027-12-14' },
      { ...input, organizationId, apartmentId: otherApartment.id, checkInOn: '2027-12-12', checkOutOn: '2027-12-16' },
      { ...input, organizationId, checkInOn: input.checkOutOn, checkOutOn: '2027-12-17' }
    ]).returning()
    const [sourceCleaning, destinationCleaning] = await db.insert(tables.cleanings).values([
      { apartmentId: apartment.id, isUrgent: true },
      { apartmentId: otherApartment.id, isUrgent: false }
    ].map(cleaning => ({
      ...cleaning, organizationId, scheduledOn: input.checkOutOn,
      tariffSnapshot: { ownerTotalEur: 0, cleanerPoolEur: 0, laundryEur: 0, serviceEur: 0 }
    }))).returning()
    const [conflict] = await db.insert(tables.icalConflicts).values({
      organizationId, apartmentId: apartment.id, importedStayId: imported!.id, existingStayId: stay.id
    }).returning()
    const newInput = { ...input, apartmentId: otherApartment.id, expectedApartmentId: apartment.id, serviceIds: services.map(service => service.id) }
    await expect(updateStay(actor, stay.id, newInput)).rejects.toMatchObject({ statusCode: 403, data: { code: 'STAY_MOVE_OWN_APARTMENT' } })
    await db.insert(tables.apartmentManagers).values({ organizationId, apartmentId: otherApartment.id, userId: actor.id })
    await expect(updateStay(actor, stay.id, newInput)).rejects.toMatchObject({ data: { code: 'STAY_OVERLAP' } })
    await expect(updateStay(actor, imported!.id, newInput)).rejects.toMatchObject({ data: { code: 'STAY_IMPORTED' } })
    expect(await calendar.listIcalConflicts(actor)).toMatchObject([{ id: conflict!.id }])
    await db.update(tables.stays).set({ checkInOn: input.checkOutOn }).where(eq(tables.stays.id, adjacent!.id))
    await expect(updateStay(actor, stay.id, newInput)).resolves.toMatchObject({ id: stay.id, apartmentId: otherApartment.id })
    await expect(updateStay(actor, stay.id, newInput)).rejects.toMatchObject({ data: { code: 'STAY_CHANGED' } })

    const charges = await db.query.financialEntries.findMany({ where: eq(tables.financialEntries.organizationId, organizationId) })
    expect(charges).toHaveLength(2)
    expect(charges.map(charge => charge.amountEur).sort()).toEqual([10, 20])
    for (const charge of charges) {
      expect(charge).toMatchObject({ apartmentId: otherApartment.id, occurredOn: input.checkInOn, managerTeamSnapshot: [{ id: actor.id, name: actor.name }] })
    }
    expect(await db.query.auditLogs.findFirst({ where: and(eq(tables.auditLogs.entityId, stay.id), eq(tables.auditLogs.action, 'stay.updated')) }))
      .toMatchObject({ payload: { fromApartmentId: apartment.id, toApartmentId: otherApartment.id } })
    expect(await db.query.cleanings.findFirst({ where: eq(tables.cleanings.id, sourceCleaning!.id) })).toMatchObject({ isUrgent: false })
    expect(await db.query.cleanings.findFirst({ where: eq(tables.cleanings.id, destinationCleaning!.id) })).toMatchObject({ isUrgent: true })
    expect(await calendar.listIcalConflicts(actor)).toEqual([])
    await expect(calendar.resolveIcalConflict(actor, conflict!.id, { decision: 'same' })).rejects.toMatchObject({ statusCode: 409 })
  })

  it('requires an active destination and both owner permissions, and exposes only the cleaning flag to the owner', async () => {
    const { actor, organizationId, apartment, otherApartment } = await fixture()
    const { updateStay, getStayDetails } = await import('../server/modules/stay/stay.service')
    const [manager] = await db.insert(tables.users).values({
      organizationId, name: 'Owner', email: `${crypto.randomUUID()}@example.test`,
      passwordHash: 'unused', status: 'active', roles: ['manager']
    }).returning()
    const owner: Actor = { ...actor, id: manager!.id, email: manager!.email, name: manager!.name, roles: ['manager'] }
    const input = { apartmentId: apartment.id, checkInOn: '2027-12-10', checkOutOn: '2027-12-15', adultCount: 2, childCount: 0 }
    const [stay] = await db.insert(tables.stays).values({ ...input, organizationId }).returning()
    const move = { ...input, apartmentId: otherApartment.id }
    await db.insert(tables.apartmentManagers).values({ organizationId, apartmentId: apartment.id, userId: owner.id })
    await expect(updateStay(owner, stay!.id, move)).rejects.toMatchObject({ statusCode: 403, data: { code: 'STAY_MOVE_OWN_APARTMENT' } })
    await db.insert(tables.apartmentManagers).values({ organizationId, apartmentId: otherApartment.id, userId: owner.id })
    await db.update(tables.apartments).set({ status: 'archived' }).where(eq(tables.apartments.id, otherApartment.id))
    await expect(updateStay(owner, stay!.id, move)).rejects.toMatchObject({ data: { code: 'STAY_APARTMENT_UNAVAILABLE' } })
    await db.update(tables.apartments).set({ status: 'active' }).where(eq(tables.apartments.id, otherApartment.id))

    const [cleaning] = await db.insert(tables.cleanings).values({
      organizationId, apartmentId: apartment.id, stayId: stay!.id, scheduledOn: input.checkOutOn, status: 'canceled',
      tariffSnapshot: { ownerTotalEur: 0, cleanerPoolEur: 0, laundryEur: 0, serviceEur: 0 }
    }).returning()
    const ownerDetails = await getStayDetails(owner, stay!.id)
    expect(ownerDetails).toMatchObject({ hasCleaning: true })
    expect(ownerDetails).not.toHaveProperty('cleaning')
    await expect(updateStay(owner, stay!.id, move)).rejects.toMatchObject({ data: { code: 'STAY_HAS_CLEANING' } })
    await expect(updateStay(owner, stay!.id, { ...input, guestComment: 'Keep the linked cleaning' }))
      .resolves.toMatchObject({ guestComment: 'Keep the linked cleaning' })
    await db.delete(tables.cleanings).where(eq(tables.cleanings.id, cleaning!.id))
    await expect(updateStay(owner, stay!.id, move)).resolves.toMatchObject({ apartmentId: otherApartment.id })
  })

  it.each(['create', 'relink'])('keeps apartment assignments consistent when a move races with %s cleaning', async (action) => {
    const { actor, organizationId, apartment, otherApartment } = await fixture()
    const { updateStay } = await import('../server/modules/stay/stay.service')
    const { createCleaning, updateCleaning } = await import('../server/modules/cleaning/cleaning.service')
    const input = { apartmentId: apartment.id, checkInOn: '2027-12-10', checkOutOn: '2027-12-15', adultCount: 2, childCount: 0 }
    const [stay] = await db.insert(tables.stays).values({ ...input, organizationId }).returning()
    await db.insert(tables.apartmentManagers).values({ organizationId, apartmentId: otherApartment.id, userId: actor.id })
    const cleaningInput = {
      apartmentId: apartment.id, scheduledOn: input.checkOutOn, ownerTotalEur: 0, cleanerPoolEur: 0, laundryEur: 0, serviceEur: 0
    }
    const unlinked = action === 'relink' ? await createCleaning(actor, cleaningInput) : undefined
    const linkedInput = { ...cleaningInput, stayId: stay!.id }
    const results = await Promise.allSettled([
      updateStay(actor, stay!.id, { ...input, apartmentId: otherApartment.id }),
      unlinked ? updateCleaning(actor, unlinked.id, linkedInput) : createCleaning(actor, linkedInput)
    ])

    const [move, link] = results
    const persisted = await db.query.stays.findFirst({ where: eq(tables.stays.id, stay!.id) })
    const cleaning = await db.query.cleanings.findFirst({ where: eq(tables.cleanings.stayId, stay!.id) })
    if (move.status === 'fulfilled') {
      expect(link).toMatchObject({ status: 'rejected', reason: { statusCode: 400 } })
      expect(persisted?.apartmentId).toBe(otherApartment.id)
      expect(cleaning).toBeUndefined()
    } else {
      expect(move.reason).toMatchObject({ data: { code: 'STAY_HAS_CLEANING' } })
      expect(link.status).toBe('fulfilled')
      expect(persisted?.apartmentId).toBe(apartment.id)
      expect(cleaning).toMatchObject({ apartmentId: apartment.id })
    }
  })
})
