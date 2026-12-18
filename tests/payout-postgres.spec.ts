import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createError } from 'h3'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import * as schema from '../server/infrastructure/database/schema'
import type { Actor } from '../server/infrastructure/auth/actor'

const url = process.env.PAYOUT_TEST_DATABASE_URL
let database: typeof import('../server/infrastructure/database/client')
let service: typeof import('../server/modules/finance/payout.service')
const range = { from: '2027-01-01', to: '2027-01-31' }

describe.skipIf(!url)('payout ledger in PostgreSQL', () => {
  beforeAll(async () => {
    if (new URL(url!).pathname !== '/aparts_payout_test') throw new Error('Use a disposable aparts_payout_test database')
    vi.stubEnv('DATABASE_URL', url!)
    vi.stubEnv('CRM_BRAND', 'aparts')
    vi.stubGlobal('createError', createError)
    database = await import('../server/infrastructure/database/client')
    await migrate(database.db, { migrationsFolder: 'server/infrastructure/database/migrations' })
    service = await import('../server/modules/finance/payout.service')
  }, 30000)
  afterAll(async () => {
    await database?.sql.end()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  async function fixture() {
    const { db } = database
    const [org] = await db.insert(schema.organizations).values({ name: 'Payout test' }).returning()
    const organizationId = org!.id
    async function member(role: Actor['roles'][number], archived = false) {
      const [user] = await db.insert(schema.users).values({ organizationId, name: role, roles: [role],
        email: crypto.randomUUID() + '@example.test', passwordHash: 'unused', status: archived ? 'archived' : 'active' }).returning()
      return user! as Actor
    }
    return { organizationId, admin: await member('administrator'), specialist: await member('specialist'), member }
  }

  it('splits by stable ID, uses Sofia completion dates and preserves manual payments after deletion', async () => {
    const { db } = database
    const { organizationId, admin, specialist, member } = await fixture()
    const cleaners = [await member('cleaner', true), await member('cleaner')].map(u => u.id).sort()
    const [hotel] = await db.insert(schema.hotels).values({ organizationId, name: 'Hotel', address: '', latitude: '0', longitude: '0' }).returning()
    const tariff = { ownerTotalEur: 25.01, cleanerPoolEur: 25.01, laundryEur: 0, serviceEur: 0 }
    const [type] = await db.insert(schema.apartmentTypes).values({ organizationId, name: 'Type', ...tariff }).returning()
    const [apt] = await db.insert(schema.apartments).values({ organizationId, hotelId: hotel!.id, apartmentTypeId: type!.id, name: 'A', capacity: 2, rooms: 1, checkInTime: '14:00', checkOutTime: '12:00' }).returning()
    const work = { organizationId, apartmentId: apt!.id, completedAt: new Date('2026-12-31T22:15:00Z'), status: 'completed' as const }
    const [cleaning] = await db.insert(schema.cleanings).values({ ...work, scheduledOn: '2026-12-31', tariffSnapshot: tariff }).returning()
    await db.insert(schema.cleaningAssignments).values(cleaners.map(cleanerId => ({ cleanerId, cleaningId: cleaning!.id })))
    const task = { ...work, title: 'Repair', createdById: admin.id, assigneeId: specialist.id, assigneePayoutEur: 40, ownerCostEur: 99 }
    await db.insert(schema.tasks).values([task, { ...task, status: 'resolved' }])
    const report = () => service.listPayouts(admin, range)
    const rows = await report()
    expect(rows.map(row => row.balance)).toEqual([40, 12.51, 12.5])
    expect(rows[1]?.userId).toBe(cleaners[0])
    for (const row of rows) {
      const [detail] = await service.listPayouts(admin, { ...range, userId: row.userId })
      expect(detail).toEqual({ ...row, lines: [expect.objectContaining({ occurredOn: range.from, amountEur: row.balance })] })
    }
    await service.createPayout(admin, { userId: cleaners[0], description: 'Paid', occurredOn: range.from, amountEur: -5 })
    await db.delete(schema.cleanings).where(eq(schema.cleanings.id, cleaning!.id))
    expect((await report()).find(row => row.userId === cleaners[0])).toMatchObject({ balance: -5, paid: 5, accrued: 0 })
  })

  it('carries debt, edits past dates, isolates roles and organizations', async () => {
    const { admin, specialist } = await fixture()
    const other = await fixture()
    const userId = specialist.id
    const input = { description: 'Bonus', occurredOn: '2026-12-31', amountEur: 30 }
    const report = async () => (await service.listPayouts(admin, { ...range, userId }))[0]
    await service.createPayout(admin, { ...input, userId })
    const payment = { description: 'Paid', occurredOn: '2027-01-02', amountEur: -10 }
    const id = (await service.createPayout(admin, { ...payment, userId }))!.id
    expect(await report()).toMatchObject({ opening: 30, paid: 10, balance: 20, allTime: 20 })
    for (const [actor, code] of [[specialist, 403], [other.admin, 404]] as const) {
      await expect(service.listPayouts(actor, { ...range, userId })).rejects.toMatchObject({ statusCode: code })
      await expect(service.createPayout(actor, { ...input, userId })).rejects.toMatchObject({ statusCode: code })
      await expect(service.updatePayout(actor, id, input)).rejects.toMatchObject({ statusCode: code })
      await expect(service.deletePayout(actor, id)).rejects.toMatchObject({ statusCode: code })
    }
    await service.updatePayout(admin, id, { ...payment, occurredOn: input.occurredOn, amountEur: -35 })
    expect(await report()).toMatchObject({ opening: -5, paid: 0, balance: -5, lines: [] })
    await service.deletePayout(admin, id)
    expect(await report()).toMatchObject({ opening: 30, balance: 30 })
  })
})
