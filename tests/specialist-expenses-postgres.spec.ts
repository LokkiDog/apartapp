import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createError } from 'h3'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import * as tables from '../server/infrastructure/database/schema'
import type { Actor } from '../server/infrastructure/auth/actor'
import { getCrmNavigation } from '../src/shared/auth/navigation'

const url = process.env.EXPENSES_TEST_DATABASE_URL
let db: typeof import('../server/infrastructure/database/client').db
let connection: typeof import('../server/infrastructure/database/client').sql
let finance: typeof import('../server/modules/finance/finance.service')
let access: typeof import('../server/modules/auth/expense-access.service')
let auth: typeof import('../server/infrastructure/auth/platform')

// Explicit opt-in and disposable DB name: never migrate an operational database.
describe.skipIf(!url)('specialist expense permissions in PostgreSQL', () => {
  beforeAll(async () => {
    if (new URL(url!).pathname !== '/aparts_expenses_test') throw new Error('Use the isolated aparts_expenses_test database only')
    vi.stubEnv('DATABASE_URL', url!)
    vi.stubEnv('CRM_BRAND', 'aparts')
    vi.stubGlobal('createError', createError)
    const database = await import('../server/infrastructure/database/client')
    db = database.db; connection = database.sql
    await migrate(db, { migrationsFolder: 'server/infrastructure/database/migrations' })
    finance = await import('../server/modules/finance/finance.service')
    access = await import('../server/modules/auth/expense-access.service')
    auth = await import('../server/infrastructure/auth/platform')
  }, 30000)
  afterAll(async () => { await connection?.end(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })

  async function fixture() {
    const [organization] = await db.insert(tables.organizations).values({ name: 'Expense test' }).returning()
    const orgId = organization!.id
    async function member(role: 'administrator' | 'specialist' | 'manager' | 'cleaner', status: 'active' | 'archived' = 'active', isSuperuser = false) {
      const [user] = await db.insert(tables.users).values({ organizationId: orgId, name: role, email: `${crypto.randomUUID()}@example.test`, passwordHash: 'unused', roles: [role], status, isSuperuser }).returning()
      return { ...user!, roles: user!.roles } as Actor & { expensesEnabled: boolean }
    }
    const administrator = await member('administrator')
    const specialist = await member('specialist')
    const [hotel] = await db.insert(tables.hotels).values({ organizationId: orgId, name: 'Hotel', address: '', latitude: '0', longitude: '0' }).returning()
    const [type] = await db.insert(tables.apartmentTypes).values({ organizationId: orgId, name: 'Type', ownerTotalEur: 0, cleanerPoolEur: 0, laundryEur: 0, serviceEur: 0 }).returning()
    const apartments = await db.insert(tables.apartments).values(['A', 'B'].map(name => ({ organizationId: orgId, hotelId: hotel!.id, apartmentTypeId: type!.id, name, capacity: 2, rooms: 1, checkInTime: '14:00', checkOutTime: '12:00' }))).returning()
    const data = { apartmentId: apartments[0]!.id, occurredOn: '2026-11-26', amountEur: 12.34, description: 'Repair' }
    return { administrator, specialist, apartments, data, member }
  }

  it('limits permission changes to administrators and non-archived specialists of the same organization', async () => {
    const f = await fixture(); const other = await fixture()
    expect(f.specialist.expensesEnabled).toBe(false)
    await expect(access.setExpenseAccess(f.specialist, f.specialist.id, true)).rejects.toMatchObject({ statusCode: 403 })
    for (const target of [other.specialist, await f.member('cleaner'), await f.member('manager'), await f.member('specialist', 'archived'), await f.member('specialist', 'active', true)]) {
      await expect(access.setExpenseAccess(f.administrator, target.id, true)).rejects.toMatchObject({ statusCode: 404 })
    }
    expect(await access.setExpenseAccess(f.administrator, f.specialist.id, true)).toEqual({ id: f.specialist.id, expensesEnabled: true, expenseApartmentIds: null })
    expect((await db.query.users.findFirst({ where: eq(tables.users.id, f.specialist.id) }))!.expensesEnabled).toBe(true)
  })

  it('keeps manual expense categories in the list and automatic statement', async () => {
    const { administrator, data } = await fixture()
    const entry = await finance.createExpense(administrator, { ...data, category: 'inventory' })
    const report = () => finance.getManagerExpenseReport(administrator, data.apartmentId, '2026-11')
    expect((await report()).lines).toMatchObject([{ category: 'inventory', amountEur: data.amountEur }])
    await finance.updateExpense(administrator, entry.id, { ...data, category: 'cleaning' })
    await finance.updateExpense(administrator, entry.id, data)
    expect(await finance.listExpenses(administrator, { from: data.occurredOn, to: data.occurredOn })).toMatchObject([{ category: 'cleaning' }])
    expect((await report()).lines).toMatchObject([{ category: 'cleaning' }])
  })

  it('allows own manual expense CRUD across all organization apartments and hides other authors and problem expenses', async () => {
    const f = await fixture(); const other = await fixture()
    const worker = { ...f.specialist, expensesEnabled: true }
    const own = await finance.createExpense(worker, f.data)
    const adminExpense = await finance.createExpense(f.administrator, f.data)
    const otherExpense = await finance.createExpense({ ...other.specialist, expensesEnabled: true }, other.data)
    const problemExpense = await finance.createFinancialEntry({ organizationId: worker.organizationId, ...f.data, type: 'manual_expense', visibility: 'manager', sourceType: 'problem_expense', sourceId: crypto.randomUUID(), createdById: worker.id })
    const query = { from: '2026-11-01', to: '2026-11-30' }
    expect((await finance.listExpenses(worker, query)).map(row => row.id)).toEqual([own.id])
    expect((await finance.listExpenses(f.administrator, query)).map(row => row.id)).toEqual(expect.arrayContaining([own.id, adminExpense.id, problemExpense!.id]))
    expect(await finance.listExpenseApartments(worker)).toEqual(f.apartments.map(row => ({ id: row.id, name: row.name, hotel: { id: row.hotelId, name: 'Hotel' } })))
    for (const denied of [adminExpense.id, otherExpense.id, problemExpense!.id]) {
      await expect(finance.updateExpense(worker, denied, f.data)).rejects.toMatchObject({ statusCode: 404 })
      await expect(finance.deleteExpense(worker, denied)).rejects.toMatchObject({ statusCode: 404 })
    }
    await expect(finance.createExpense(worker, other.data)).rejects.toMatchObject({ statusCode: 404 })
    await expect(finance.updateExpense(worker, own.id, other.data)).rejects.toMatchObject({ statusCode: 404 })
    expect(await finance.updateExpense(worker, own.id, { ...f.data, apartmentId: f.apartments[1]!.id, amountEur: 20 })).toMatchObject({ apartmentId: f.apartments[1]!.id, amountEur: 20 })
    expect(await finance.deleteExpense(worker, own.id)).toEqual({ ok: true })
    expect(await finance.listExpenses(worker, query)).toEqual([])
    expect(await finance.updateExpense(f.administrator, adminExpense.id, { ...f.data, amountEur: 30 })).toMatchObject({ amountEur: 30 })
    expect(await finance.deleteExpense(f.administrator, adminExpense.id)).toEqual({ ok: true })
  })

  it('reads permission changes for an existing session and immediately rejects all expense operations after revocation', async () => {
    const f = await fixture()
    const [session] = await db.insert(tables.platformSessions).values({ userId: f.specialist.id, organizationId: f.specialist.organizationId, expiresAt: auth.sessionExpiry() }).returning()
    vi.stubGlobal('requireUserSession', async () => ({ user: { id: f.specialist.id, platformSessionId: session!.id, sessionVersion: auth.SESSION_VERSION } }))
    const principal = () => auth.requirePrincipal({} as any, false)
    await access.setExpenseAccess(f.administrator, f.specialist.id, true)
    const enabled = await principal()
    expect(enabled.expensesEnabled).toBe(true)
    expect(getCrmNavigation(enabled, key => key).specialistWork.map(item => item.to)).toContain('/expenses')
    const entry = await finance.createExpense(enabled, f.data)
    await access.setExpenseAccess(f.administrator, f.specialist.id, false)
    const revoked = await principal()
    expect(revoked.expensesEnabled).toBe(false)
    expect(getCrmNavigation(revoked, key => key).specialistWork.map(item => item.to)).not.toContain('/expenses')
    const query = { from: '2026-11-01', to: '2026-11-30' }
    for (const actor of [revoked, { ...revoked, roles: ['manager'] as Actor['roles'], expensesEnabled: true }, { ...revoked, roles: ['cleaner'] as Actor['roles'], expensesEnabled: true }]) {
      for (const operation of [() => finance.listExpenses(actor, query), () => finance.listExpenseApartments(actor), () => finance.createExpense(actor, f.data), () => finance.updateExpense(actor, entry.id, f.data), () => finance.deleteExpense(actor, entry.id)]) {
        await expect(operation()).rejects.toMatchObject({ statusCode: 403 })
      }
    }
    expect((await finance.listExpenses(f.administrator, query)).map(row => row.id)).toContain(entry.id)
  })
  it('enforces selected apartments for reads and mutations and refreshes the scope of an existing session', async () => {
    const f = await fixture(); const other = await fixture()
    const unrestricted = { ...f.specialist, expensesEnabled: true }
    const first = await finance.createExpense(unrestricted, f.data)
    const second = await finance.createExpense(unrestricted, { ...f.data, apartmentId: f.apartments[1]!.id })
    const [session] = await db.insert(tables.platformSessions).values({ userId: f.specialist.id, organizationId: f.specialist.organizationId, expiresAt: auth.sessionExpiry() }).returning()
    vi.stubGlobal('requireUserSession', async () => ({ user: { id: f.specialist.id, platformSessionId: session!.id, sessionVersion: auth.SESSION_VERSION } }))
    const principal = () => auth.requirePrincipal({} as any, false)
    const query = { from: '2026-11-01', to: '2026-11-30' }
    const selected = [f.apartments[0]!.id]
    await access.setExpenseAccess(f.administrator, f.specialist.id, true, selected)
    const worker = await principal()
    expect(worker.expenseApartmentIds).toEqual(selected)
    expect((await finance.listExpenseApartments(worker)).map(row => row.id)).toEqual(selected)
    expect((await finance.listExpenses(worker, query)).map(row => row.id)).toEqual([first.id])
    expect(await finance.listExpenses(worker, { ...query, apartmentId: f.apartments[1]!.id })).toEqual([])
    await expect(finance.createExpense(worker, { ...f.data, apartmentId: f.apartments[1]!.id })).rejects.toMatchObject({ statusCode: 404 })
    await expect(finance.updateExpense(worker, first.id, { ...f.data, apartmentId: f.apartments[1]!.id })).rejects.toMatchObject({ statusCode: 404 })
    await expect(finance.updateExpense(worker, second.id, f.data)).rejects.toMatchObject({ statusCode: 404 })
    await expect(finance.deleteExpense(worker, second.id)).rejects.toMatchObject({ statusCode: 404 })
    expect(await finance.updateExpense(worker, first.id, { ...f.data, amountEur: 44 })).toMatchObject({ amountEur: 44 })
    expect(await finance.createExpense(worker, f.data)).toMatchObject({ apartmentId: selected[0] })
    // Foreign/missing IDs and an enabled empty selection never widen or erase the saved scope.
    for (const invalid of [[other.apartments[0]!.id], [crypto.randomUUID()], []]) {
      await expect(access.setExpenseAccess(f.administrator, f.specialist.id, true, invalid)).rejects.toMatchObject({ statusCode: 400 })
      expect((await principal()).expenseApartmentIds).toEqual(selected)
    }
    // Legacy requests that only toggle the section preserve the apartment scope.
    await access.setExpenseAccess(f.administrator, f.specialist.id, false)
    await access.setExpenseAccess(f.administrator, f.specialist.id, true)
    expect((await principal()).expenseApartmentIds).toEqual(selected)
    expect((await finance.listExpenses(f.administrator, query)).map(row => row.id)).toContain(second.id)
    await access.setExpenseAccess(f.administrator, f.specialist.id, true, null)
    expect((await finance.listExpenseApartments(await principal())).map(row => row.id)).toEqual(f.apartments.map(row => row.id))
    expect(await finance.deleteExpense(await principal(), second.id)).toEqual({ ok: true })
  })

})
