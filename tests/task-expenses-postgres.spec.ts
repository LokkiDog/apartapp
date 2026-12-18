import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createError } from 'h3'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import * as schema from '../server/infrastructure/database/schema'
import type { Actor } from '../server/infrastructure/auth/actor'

const url = process.env.TASK_EXPENSE_TEST_DATABASE_URL
let database: typeof import('../server/infrastructure/database/client')
let service: typeof import('../server/modules/task/task.service')
const range = { from: '2027-01-01', to: '2027-01-31' }

describe.skipIf(!url)('task expenses in PostgreSQL', () => {
  beforeAll(async () => {
    if (new URL(url!).pathname !== '/aparts_task_expenses_test') throw new Error('Use a disposable aparts_task_expenses_test database')
    vi.stubEnv('DATABASE_URL', url!)
    vi.stubEnv('CRM_BRAND', 'aparts')
    vi.stubGlobal('createError', createError)
    database = await import('../server/infrastructure/database/client')
    await migrate(database.db, { migrationsFolder: 'server/infrastructure/database/migrations' })
    service = await import('../server/modules/task/task.service')
  }, 30000)
  afterAll(async () => {
    await database?.sql.end()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  async function fixture() {
    const { db } = database
    const [org] = await db.insert(schema.organizations).values({ name: 'Task expense test' }).returning()
    const organizationId = org!.id
    async function member(role: Actor['roles'][number], archived = false) {
      const [user] = await db.insert(schema.users).values({ organizationId, name: role, roles: [role],
        email: crypto.randomUUID() + '@example.test', passwordHash: 'unused', status: archived ? 'archived' : 'active' }).returning()
      return user! as Actor
    }
    return { organizationId, admin: await member('administrator'), specialist: await member('specialist'), member }
  }

  it('posts only the itemized costs once, at administrator review, without changing payout', async () => {
    const finance = await import('../server/modules/finance/finance.service')
    const { db } = database
    const { organizationId, admin, specialist, member } = await fixture()
    const [hotel] = await db.insert(schema.hotels).values({ organizationId, name: 'Hotel', address: '', latitude: '0', longitude: '0' }).returning()
    const [type] = await db.insert(schema.apartmentTypes).values({ organizationId, name: 'Type', ownerTotalEur: 0, cleanerPoolEur: 0, laundryEur: 0, serviceEur: 0 }).returning()
    const [apt] = await db.insert(schema.apartments).values({ organizationId, hotelId: hotel!.id, apartmentTypeId: type!.id, name: 'A', capacity: 2, rooms: 1, checkInTime: '14:00', checkOutTime: '12:00' }).returning()
    const [task] = await db.insert(schema.tasks).values({ organizationId, apartmentId: apt!.id, title: 'Repair', createdById: admin.id, assigneeId: specialist.id, assigneePayoutEur: 40, ownerCostEur: 99 }).returning()
    const id = task!.id
    const expenses = [
      { category: 'task', occurredOn: '2027-01-11', amountEur: 12.34, description: 'Work' },
      { category: 'task', occurredOn: '2027-01-12', amountEur: 5.55, description: 'Parts' }
    ]
    const entries = () => finance.listExpenses(admin, range)
    const draft = { checklist: [], expenses: expenses.map(line => ({ ...line, category: 'inventory' })), ownerCostEur: 100 }
    await expect(service.saveTaskProgress(await member('cleaner'), id, draft)).rejects.toMatchObject({ statusCode: 403 })
    await service.saveTaskProgress(specialist, id, draft)
    await expect(service.completeTask(specialist, id, { checklist: [] })).resolves.toMatchObject({ ownerCostEur: 17.89, expenses })
    expect(await entries()).toEqual([])
    await expect(service.closeTask(specialist, id, draft)).rejects.toMatchObject({ statusCode: 403 })
    await expect(service.closeTask(admin, id, { checklist: [] })).resolves.toMatchObject({ assigneePayoutEur: 40 })
    await expect(service.closeTask(admin, id, draft)).rejects.toMatchObject({ statusCode: 409 })
    const rows = await entries()
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ ...expenses[1], apartmentId: apt!.id, taskId: id })
    expect(await db.select().from(schema.financialEntries).where(eq(schema.financialEntries.organizationId, organizationId))).toHaveLength(2)
    const report = await finance.getManagerExpenseReport(admin, apt!.id, '2027-01')
    expect(report.lines).toEqual(expect.arrayContaining(expenses.map(item => expect.objectContaining(item))))
    await finance.updateExpense(admin, rows[0]!.id, { ...rows[0], category: 'other' })
    expect((await entries())[0]?.category).toBe('task')
    await finance.deleteExpense(admin, rows[0]!.id)
    const list = await service.listTasks(specialist)
    expect(Array.isArray(list) && list[0]).toMatchObject({ expenses: [expenses[0]], ownerCostEur: 12.34 })
    await service.deleteTask(admin, id)
    expect(await entries()).toEqual([])
  })
})
