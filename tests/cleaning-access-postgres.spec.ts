import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createError, defineEventHandler } from 'h3'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import * as tables from '../server/infrastructure/database/schema'
import type { Actor } from '../server/infrastructure/auth/actor'

const url = process.env.CLEANING_TEST_DATABASE_URL
let connection: typeof import('../server/infrastructure/database/client').sql
let db: typeof import('../server/infrastructure/database/client').db
let actor: Actor
vi.mock('../server/infrastructure/auth/actor', async original => ({
  ...await original<typeof import('../server/infrastructure/auth/actor')>(),
  requireActor: async () => actor
}))

describe.skipIf(!url)('cleaning assignment scope in PostgreSQL', () => {
  beforeAll(async () => {
    if (new URL(url!).pathname !== '/aparts_cleaning_access_test') throw new Error('Use an isolated cleaning access database')
    vi.stubEnv('DATABASE_URL', url!)
    vi.stubEnv('CRM_BRAND', 'aparts')
    vi.stubGlobal('createError', createError)
    vi.stubGlobal('defineEventHandler', defineEventHandler)
    const client = await import('../server/infrastructure/database/client')
    db = client.db
    connection = client.sql
    await migrate(db, { migrationsFolder: 'server/infrastructure/database/migrations' })
  }, 30000)
  afterAll(async () => {
    await connection?.end()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('isolates lists, history, detail, dashboard and photos, including after reassignment', async () => {
    const { listCleanings, updateCleaningLinen } = await import('../server/modules/cleaning/cleaning.service')
    const { requireCleaningPhotoApartment } = await import('../server/modules/cleaning/cleaning-apartment-photos.service')
    const { dashboardSummary } = await import('../server/modules/dashboard/dashboard.service')
    const detail = (await import('../server/api/cleanings/[id].get')).default
    const open = (id: string) => {
      vi.stubGlobal('getRouterParam', () => id)
      return detail({} as Parameters<typeof detail>[0])
    }
    const [org] = await db.insert(tables.organizations).values({ name: 'Access test' }).returning()
    const organizationId = org!.id
    const [first, second] = await db.insert(tables.users).values(['A', 'B'].map(name => ({
      organizationId, name, email: `${crypto.randomUUID()}@example.test`, passwordHash: 'unused', roles: ['cleaner' as const]
    }))).returning()
    const [hotel] = await db.insert(tables.hotels).values({ organizationId, name: 'Hotel', address: '', latitude: '0', longitude: '0' }).returning()
    const tariffSnapshot = { ownerTotalEur: 10, cleanerPoolEur: 10, laundryEur: 0, serviceEur: 0 }
    const [type] = await db.insert(tables.apartmentTypes).values({ organizationId, name: 'Type', ...tariffSnapshot }).returning()
    const [apt] = await db.insert(tables.apartments).values({ organizationId, hotelId: hotel!.id, apartmentTypeId: type!.id, name: 'A', capacity: 2, rooms: 1, checkInTime: '14:00', checkOutTime: '12:00' }).returning()

    async function create(ids: string[], history = false) {
      const [row] = await db.insert(tables.cleanings).values({
        organizationId, apartmentId: apt!.id, tariffSnapshot, scheduledOn: history ? '2020-01-01' : '2099-01-01',
        status: history ? 'completed' : ids.length ? 'assigned' : 'unassigned', linenCollected: history
      }).returning()
      if (ids.length) await db.insert(tables.cleaningAssignments).values(ids.map(cleanerId => ({ cleanerId, cleaningId: row!.id })))
      return row!.id
    }
    const mine = await create([first!.id])
    const shared = await create([first!.id, second!.id])
    const other = await create([second!.id])
    const empty = await create([])
    const past = await create([first!.id], true)
    await create([second!.id], true)
    for (const roles of [['cleaner'], ['cleaner', 'specialist']] as Actor['roles'][]) {
      actor = { ...first!, roles } as Actor
      const active = await listCleanings(actor, { view: 'operational', limit: 50 })
      expect(Array.isArray(active) && active.map(item => item.id).sort()).toEqual([mine, shared].sort())
      const history = await listCleanings(actor, { view: 'history', limit: 50 })
      expect(!Array.isArray(history) && history.items.map(item => item.id)).toEqual([past])
      expect((await dashboardSummary(actor, '2099-01')).cleanings).toMatchObject({ count: 2, cleanerPoolEur: 20 })
      await expect(open(shared)).resolves.toMatchObject({ id: shared })
      for (const id of [other, empty]) {
        await expect(open(id)).rejects.toMatchObject({ statusCode: 404 })
        await expect(requireCleaningPhotoApartment(actor, id)).rejects.toMatchObject({ statusCode: 404 })
        await expect(updateCleaningLinen(actor, id, { collected: true })).rejects.toMatchObject({ statusCode: 403 })
      }
    }
    await db.delete(tables.cleaningAssignments).where(eq(tables.cleaningAssignments.cleanerId, first!.id))
    expect(await listCleanings(actor)).toEqual([])
    await expect(open(shared)).rejects.toMatchObject({ statusCode: 404 })
    actor = second! as Actor
    await expect(open(shared)).resolves.toMatchObject({ id: shared })
  })
})
