import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { eq } from 'drizzle-orm'
import { createError } from 'h3'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import * as tables from '../server/infrastructure/database/schema'
import type { Actor } from '../server/infrastructure/auth/actor'

const url = process.env.AVAILABILITY_TEST_DATABASE_URL
describe.skipIf(!url)('availability in PostgreSQL', () => {
  let client: typeof import('../server/infrastructure/database/client')
  let search: typeof import('../server/modules/stay/availability.service').searchAvailability
  const today = '2027-01-01'
  const q = { from: '2027-01-10', to: '2027-01-17', mode: 'exact', onlyMine: false, adultCount: 2, childCount: 1 }
  beforeAll(async () => {
    const target = new URL(url!)
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || !/^\/aparts_availability_test_[a-z0-9]+$/.test(target.pathname)) throw new Error('Use an isolated local availability test database')
    vi.stubEnv('DATABASE_URL', url!)
    vi.stubGlobal('createError', createError)
    client = await import('../server/infrastructure/database/client')
    await migrate(client.db, { migrationsFolder: 'server/infrastructure/database/migrations' })
    search = (await import('../server/modules/stay/availability.service')).searchAvailability
  }, 30000)
  afterAll(async () => {
    await client?.sql.end()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })
  async function fixture() {
    const { db } = client
    const [org] = await db.insert(tables.organizations).values({ name: 'Test' }).returning()
    const organizationId = org!.id
    const account = { organizationId, passwordHash: 'unused', status: 'active' as const }
    const [admin, vika] = await db.insert(tables.users).values([
      { ...account, name: 'Admin', email: crypto.randomUUID() + '@example.test', roles: ['administrator'] },
      { ...account, name: 'Vika', email: crypto.randomUUID() + '@example.test', roles: ['manager'], isVika: true }
    ]).returning()
    const actor: Actor = { organizationId, id: admin!.id, name: 'Admin', email: admin!.email, roles: ['administrator'], locale: 'ru', vikaEnabled: true }
    const [hotel] = await db.insert(tables.hotels).values({ organizationId, name: 'Hotel', address: '', latitude: '0', longitude: '0' }).returning()
    const [type] = await db.insert(tables.apartmentTypes).values({ organizationId, name: 'Room', ownerTotalEur: 0, cleanerPoolEur: 0, laundryEur: 0, serviceEur: 0 }).returning()
    const base = { organizationId, hotelId: hotel!.id, apartmentTypeId: type!.id, capacity: 4, rooms: 2, checkInTime: '15:00', checkOutTime: '11:00' }
    const [one, two] = await db.insert(tables.apartments).values([{ ...base, name: '101' }, { ...base, name: '102' }, { ...base, name: '103', status: 'inactive' }]).returning()
    await db.insert(tables.apartmentManagers).values([{ organizationId, apartmentId: one!.id, userId: admin!.id }, { organizationId, apartmentId: two!.id, userId: vika!.id }])
    await db.insert(tables.apartmentPublications).values({ organizationId, apartmentId: one!.id, slug: 'studio', amenities: ['air_conditioning', 'parking'], translations: { ru: { title: 'Room', summary: '', description: '', location: '' } } })
    return { actor, one: one!, two: two!, manager: { ...actor, roles: ['manager'], id: vika!.id } as Actor }
  }
  it('isolates scopes, applies all filters together, and links only live publications', async () => {
    const { actor, one, two, manager } = await fixture()
    const other = await fixture()
    expect(await search(actor, q, today)).toHaveLength(2)
    expect(await search(actor, { ...q, apartmentIds: [other.one.id] }, today)).toEqual([])
    expect(await search(manager, q, today)).toMatchObject([{ id: two.id }])
    expect(await search(actor, { ...q, onlyVika: true }, today)).toMatchObject([{ id: two.id }])
    expect(await search(actor, { ...q, onlyMine: true, onlyVika: true }, today)).toEqual([])
    await expect(search({ ...actor, roles: ['cleaner'] }, q, today)).rejects.toMatchObject({ statusCode: 403 })
    const filters = { ...q, rooms: 2, onlyMine: true, amenities: ['air_conditioning', 'parking'], hotelIds: [one.hotelId], typeIds: [one.apartmentTypeId], apartmentIds: [one.id] }
    expect(await search(actor, filters, today)).toMatchObject([{ id: one.id, url: null }])
    for (const patch of [{ hotelIds: [other.one.hotelId] }, { typeIds: [other.one.apartmentTypeId] }, { rooms: 3 }, { childCount: 3 }, { amenities: ['parking', 'wifi'] }]) {
      expect(await search(actor, { ...filters, ...patch }, today)).toEqual([])
    }
    const websiteUrl = 'https://' + actor.organizationId + '.example.test'
    await client.db.insert(tables.publicSites).values({ organizationId: actor.organizationId, websiteUrl, enabled: true })
    await client.db.update(tables.apartmentPublications).set({ published: true }).where(eq(tables.apartmentPublications.apartmentId, one.id))
    expect(await search(actor, filters, today)).toMatchObject([{ url: websiteUrl + '/apartments/studio' }])
  })
  it('ignores canceled stays and rejects a stale booking after an iCal import', async () => {
    const { actor, one } = await fixture()
    const booking = { organizationId: actor.organizationId, apartmentId: one.id, checkInOn: q.from, checkOutOn: q.to, adultCount: 2, childCount: 1 }
    await client.db.insert(tables.stays).values({ ...booking, state: 'canceled' })
    expect(await search(actor, { ...q, onlyMine: true }, today)).toHaveLength(1)
    await client.db.insert(tables.stays).values({ ...booking, source: 'ical' })
    expect(await search(actor, { ...q, onlyMine: true }, today)).toEqual([])
    const { createStay } = await import('../server/modules/stay/stay.service')
    await expect(createStay(actor, booking)).rejects.toMatchObject({ statusCode: 409, data: { code: 'STAY_OVERLAP' } })
  })
})
