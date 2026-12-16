import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import * as tables from '../server/infrastructure/database/schema'
import type { Actor } from '../server/infrastructure/auth/actor'

const url = process.env.DASHBOARD_TEST_DATABASE_URL
describe.skipIf(!url)('dashboard in PostgreSQL', () => {
  let client: typeof import('../server/infrastructure/database/client')
  let preferences: typeof import('../server/modules/dashboard/preference.service')
  let bookings: typeof import('../server/modules/dashboard/bookings.service')
  beforeAll(async () => {
    const target = new URL(url!)
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || !/^\/aparts_dashboard_test_[a-z0-9]+$/.test(target.pathname)) throw new Error('Use an isolated local dashboard test database')
    vi.stubEnv('DATABASE_URL', url!)
    client = await import('../server/infrastructure/database/client')
    await migrate(client.db, { migrationsFolder: 'server/infrastructure/database/migrations' })
    preferences = await import('../server/modules/dashboard/preference.service')
    bookings = await import('../server/modules/dashboard/bookings.service')
  }, 30000)
  afterAll(async () => {
    await client?.sql.end()
    vi.unstubAllEnvs()
  })
  async function fixture(): Promise<Actor> {
    const { db } = client
    const [org] = await db.insert(tables.organizations).values({ name: 'Test' }).returning()
    const organizationId = org!.id
    const [user] = await db.insert(tables.users).values({ organizationId, name: 'Admin', email: crypto.randomUUID() + '@example.test',
      passwordHash: 'unused', roles: ['administrator'], status: 'active' }).returning()
    const [hotel] = await db.insert(tables.hotels).values({ organizationId, name: 'Hotel', address: '', latitude: '0', longitude: '0' }).returning()
    const [type] = await db.insert(tables.apartmentTypes).values({ organizationId, name: 'Room', ownerTotalEur: 0, cleanerPoolEur: 0, laundryEur: 0, serviceEur: 0 }).returning()
    const apartment = { organizationId, hotelId: hotel!.id, apartmentTypeId: type!.id, capacity: 2, rooms: 1, checkInTime: '15:00', checkOutTime: '11:00' }
    const [room] = await db.insert(tables.apartments).values([{ ...apartment, name: '101' }, { ...apartment, name: '102', status: 'inactive' }]).returning()
    const stay = { organizationId, apartmentId: room!.id, adultCount: 1, childCount: 0, checkInOn: '2026-12-15', checkOutOn: '2026-12-17' }
    await db.insert(tables.stays).values([stay, { ...stay, state: 'canceled' }])
    return { organizationId, id: user!.id, email: user!.email, name: user!.name, locale: 'ru', roles: ['administrator'] }
  }
  it('isolates preferences by user and organization and updates the same record', async () => {
    const actor = await fixture()
    const other = await fixture()
    expect(await preferences.dashboardPreference(actor)).toEqual({ view: 'cleanings' })
    await preferences.saveDashboardPreference(actor, { view: 'bookings' })
    expect(await preferences.dashboardPreference(actor)).toEqual({ view: 'bookings' })
    expect(await preferences.dashboardPreference({ ...actor, organizationId: other.organizationId })).toEqual({ view: 'cleanings' })
    expect(await preferences.dashboardPreference({ ...actor, id: other.id })).toEqual({ view: 'cleanings' })
    await preferences.saveDashboardPreference(actor, { view: 'cleanings' })
    expect(await preferences.dashboardPreference(actor)).toEqual({ view: 'cleanings' })
  })
  it('returns only active bookings and apartments within the selected scope', async () => {
    const actor = await fixture()
    const now = new Date('2026-12-15T10:00:00Z')
    const result = await bookings.dashboardBookings(actor, {}, now)
    expect(result.total).toBe(1)
    expect(result.stays).toHaveLength(1)
    expect(result.days[0]?.occupancy).toBe(100)
    expect((await bookings.dashboardBookings(actor, { onlyMine: true }, now)).total).toBe(0)
  })
})
