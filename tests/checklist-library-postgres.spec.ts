import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { createError } from 'h3'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Actor } from '../server/infrastructure/auth/actor'
import * as tables from '../server/infrastructure/database/schema'
import { buildCleaningChecklist } from '../shared/contracts/crm'

const url = process.env.CHECKLIST_TEST_DATABASE_URL
const folder = 'server/infrastructure/database/migrations'
const tariff = { ownerTotalEur: 0, cleanerPoolEur: 0, laundryEur: 0, serviceEur: 0 }
const legacyEntries = ['Вход', { name: 'Кухня', items: ['Стол', 'Пол'] }]
let db: typeof import('../server/infrastructure/database/client').db
let connection: typeof import('../server/infrastructure/database/client').sql
let library: typeof import('../server/modules/checklist/checklist.service')
let apartments: typeof import('../server/modules/apartment/apartment.service')
let cleanings: typeof import('../server/modules/cleaning/cleaning.service')
let tasks: typeof import('../server/modules/task/task.service')
let problems: typeof import('../server/modules/problem/problem.service')

async function fixture() {
  // This fixture also runs before migrations 0079 and 0080.
  const [organization] = await connection<{ id: string }[]>`insert into organizations (name) values ('Checklist test') returning id`
  const organizationId = organization!.id
  const [user] = await connection<{ id: string; email: string; name: string }[]>`
    insert into users (organization_id, name, email, password_hash, status, roles)
    values (${organizationId}, 'Administrator', ${crypto.randomUUID() + '@example.test'}, 'unused', 'active', '{administrator}')
    returning id, email, name`
  const actor: Actor = { id: user!.id, organizationId, email: user!.email, name: user!.name, roles: ['administrator'], locale: 'ru' }
  const [hotel] = await db.insert(tables.hotels).values({ organizationId, name: 'Hotel', address: '', latitude: '0', longitude: '0' }).returning()
  return { actor, hotelId: hotel!.id }
}

function apartmentInput(hotelId: string, apartmentTypeId: string) {
  return { hotelId, apartmentTypeId, name: 'Unit', capacity: 2, rooms: 1, checkInTime: '15:00', checkOutTime: '11:00' }
}

describe.skipIf(!url)('checklist library in PostgreSQL', () => {
  let legacy: { actor: Actor; typeId: string; apartmentId: string; cleaningId: string }
  const legacyProgress = [{ label: 'Вход', checked: true }]

  beforeAll(async () => {
    const target = new URL(url!)
    if (!['localhost', '127.0.0.1'].includes(target.hostname) || target.pathname !== '/aparts_checklist_test') {
      throw new Error('Use only a local disposable aparts_checklist_test database')
    }
    vi.stubEnv('CRM_BRAND', 'aparts')
    vi.stubEnv('DATABASE_URL', url!)
    vi.stubGlobal('createError', createError)
    vi.stubGlobal('useRuntimeConfig', () => ({}))
    const database = await import('../server/infrastructure/database/client')
    db = database.db
    connection = database.sql
    const [existing] = await connection`select to_regclass('public.checklist_templates') as name`
    if (existing?.name) throw new Error('Start with a fresh aparts_checklist_test database to verify migration 0078')
    const previous = await mkdtemp(join(tmpdir(), 'aparts-checklist-migrations-'))
    try {
      const journal = JSON.parse(await readFile(join(folder, 'meta/_journal.json'), 'utf8'))
      journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx < 78)
      await mkdir(join(previous, 'meta'))
      await writeFile(join(previous, 'meta/_journal.json'), JSON.stringify(journal))
      await Promise.all(journal.entries.map(({ tag }: { tag: string }) => symlink(resolve(folder, `${tag}.sql`), join(previous, `${tag}.sql`))))
      await migrate(db, { migrationsFolder: previous })
      const { actor, hotelId } = await fixture()
      const [type] = await connection<{ id: string }[]>`
        insert into apartment_types (organization_id, name, owner_total_eur, cleaner_pool_eur, laundry_eur, service_eur, default_checklist)
        values (${actor.organizationId}, 'Студия', 0, 0, 0, 0, ${JSON.stringify(legacyEntries)}::jsonb) returning id`
      const [apartment] = await connection<{ id: string }[]>`
        insert into apartments (organization_id, hotel_id, apartment_type_id, name, capacity, rooms, check_in_time, check_out_time, additional_checklist)
        values (${actor.organizationId}, ${hotelId}, ${type!.id}, 'Unit', 2, 1, '15:00', '11:00', '["Балкон"]'::jsonb) returning id`
      const [cleaning] = await connection<{ id: string }[]>`
        insert into cleanings (organization_id, apartment_id, scheduled_on, tariff_snapshot, status, checklist)
        values (${actor.organizationId}, ${apartment!.id}, '2000-01-01', ${JSON.stringify(tariff)}::jsonb, 'completed', ${JSON.stringify(legacyProgress)}::jsonb)
        returning id`
      legacy = { actor, typeId: type!.id, apartmentId: apartment!.id, cleaningId: cleaning!.id }
      await migrate(db, { migrationsFolder: folder })
    } finally {
      await rm(previous, { recursive: true, force: true })
    }
    library = await import('../server/modules/checklist/checklist.service')
    apartments = await import('../server/modules/apartment/apartment.service')
    cleanings = await import('../server/modules/cleaning/cleaning.service')
    tasks = await import('../server/modules/task/task.service')
    problems = await import('../server/modules/problem/problem.service')
  }, 30000)

  afterAll(async () => {
    await connection?.end()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('imports a type once, preserving its groups, apartment additions and historical progress', async () => {
    const [template] = await library.listChecklistTemplates(legacy.actor)
    expect(template).toEqual({ id: legacy.typeId, name: 'Студия', entries: legacyEntries })
    expect(await apartments.listApartmentTypes(legacy.actor)).toMatchObject([{
      defaultChecklist: legacyEntries,
      checklistConfiguration: { entries: [], templateIds: [template!.id] }
    }])
    expect(await apartments.getApartment(legacy.actor, legacy.apartmentId)).toMatchObject({ additionalChecklist: ['Балкон'] })
    expect(await db.query.cleanings.findFirst({ where: eq(tables.cleanings.id, legacy.cleaningId) })).toMatchObject({ checklist: legacyProgress })
  })

  it('scopes the catalogue and attachment IDs to the organization and protects templates in use', async () => {
    const { actor } = await fixture()
    const { actor: other, hotelId } = await fixture()
    const template = (await library.createChecklistTemplate(actor, { name: 'Вход', entries: ['Дверь'] }))!
    const type = (await apartments.createApartmentType(other, { name: 'Type', ...tariff }))!
    const configuration = { entries: [], templateIds: [template.id] }
    await expect(library.listChecklistTemplates(other)).resolves.toEqual([])
    await expect(library.updateChecklistTemplate(other, template.id, { name: 'Вход', entries: ['Дверь'] })).rejects.toMatchObject({ statusCode: 404 })
    await expect(library.deleteChecklistTemplate(other, template.id)).rejects.toMatchObject({ statusCode: 404 })
    const manager = { ...actor, roles: ['manager'] as Actor['roles'] }
    await expect(library.listChecklistTemplates(manager)).rejects.toMatchObject({ statusCode: 403 })
    await expect(library.createChecklistTemplate(manager, { name: 'Вход', entries: ['Дверь'] })).rejects.toMatchObject({ statusCode: 403 })
    await expect(apartments.updateApartmentType(other, type.id, { name: type.name, ...tariff, checklistConfiguration: configuration })).rejects.toMatchObject({ statusCode: 400 })
    await expect(apartments.createApartment(other, { ...apartmentInput(hotelId, type.id), checklistConfiguration: configuration })).rejects.toMatchObject({ statusCode: 400 })

    const linked = (await apartments.createApartmentType(actor, { name: 'Linked', ...tariff, checklistConfiguration: configuration }))!
    await expect(library.deleteChecklistTemplate(actor, template.id)).rejects.toMatchObject({ statusCode: 409 })
    await apartments.updateApartmentType(actor, linked.id, { name: linked.name, ...tariff, checklistConfiguration: { entries: [], templateIds: [] } })
    await expect(library.deleteChecklistTemplate(actor, template.id)).resolves.toEqual({ ok: true })
  })

  it('updates inherited future work and rolls back oversized template edits', async () => {
    const { actor, hotelId } = await fixture()
    const template = (await library.createChecklistTemplate(actor, { name: 'Уборка', entries: ['Локальный пункт'] }))!
    const second = (await library.createChecklistTemplate(actor, { name: 'Санузел', entries: [{ name: 'Санузел', items: ['Вымыть пол'] }] }))!
    const configuration = { entries: ['Проверить вход'], templateIds: [second.id, template.id] }
    const type = (await apartments.createApartmentType(actor, { name: 'Type', ...tariff, checklistConfiguration: configuration }))!
    const apartment = await apartments.createApartment(actor, { ...apartmentInput(hotelId, type.id), checklistConfiguration: { entries: [], templateIds: [template.id] } })
    const before = buildCleaningChecklist(['Проверить вход', { name: 'Санузел', items: ['Вымыть пол'] }, 'Локальный пункт', 'Локальный пункт'])
    const input = { ...tariff, apartmentId: apartment.id, scheduledOn: '2099-01-01' }
    const standard = await cleanings.createCleaning(actor, input)
    const customized = await cleanings.createCleaning(actor, { ...input, checklist: before, checklistCustomized: true })
    const checked = [{ ...before[0]!, checked: true }, ...before.slice(1)]
    const [started, past, progressed, legacyStandard] = await db.insert(tables.cleanings).values([
      { scheduledOn: input.scheduledOn, status: 'in_progress', checklist: before },
      { scheduledOn: '2000-01-01', status: 'assigned', checklist: before },
      { scheduledOn: input.scheduledOn, status: 'assigned', checklist: checked },
      { scheduledOn: input.scheduledOn, status: 'assigned', checklist: before }
    ].map(row => ({ ...row, organizationId: actor.organizationId, apartmentId: apartment.id, tariffSnapshot: tariff } as typeof tables.cleanings.$inferInsert))).returning()
    expect(standard).toMatchObject({ checklist: before, checklistCustomized: false })
    expect(customized).toMatchObject({ checklist: before, checklistCustomized: true })

    await library.updateChecklistTemplate(actor, template.id, { name: 'Уборка', entries: ['Проверить балкон'] })
    const after = buildCleaningChecklist(['Проверить вход', { name: 'Санузел', items: ['Вымыть пол'] }, 'Проверить балкон', 'Проверить балкон'])
    const stored = async (id: string) => db.query.cleanings.findFirst({ where: eq(tables.cleanings.id, id) })
    await expect(stored(standard.id)).resolves.toMatchObject({ checklist: after })
    await expect(stored(legacyStandard!.id)).resolves.toMatchObject({ checklist: after })
    for (const cleaning of [customized, started!, past!]) await expect(stored(cleaning.id)).resolves.toMatchObject({ checklist: before })
    await expect(stored(progressed!.id)).resolves.toMatchObject({ checklist: checked })

    await expect(library.updateChecklistTemplate(actor, template.id, { name: 'Слишком длинный', entries: Array.from({ length: 100 }, () => 'Пункт') })).rejects.toMatchObject({ statusCode: 400 })
    expect((await library.listChecklistTemplates(actor)).find(item => item.id === template.id)).toMatchObject({ name: 'Уборка', entries: ['Проверить балкон'] })
    await expect(stored(standard.id)).resolves.toMatchObject({ checklist: after })
    expect(await apartments.getApartment(actor, apartment.id)).toMatchObject({ additionalChecklist: ['Проверить балкон'] })

    await cleanings.updateCleaning(actor, customized.id, { ...input, checklistCustomized: false })
    await expect(stored(customized.id)).resolves.toMatchObject({ checklist: after, checklistCustomized: false })
  })

  it('closes a linked task with its problem once and preserves the payout and owner charge', async () => {
    const { actor, hotelId } = await fixture()
    const type = (await apartments.createApartmentType(actor, { name: 'Type', ...tariff }))!
    const apartment = await apartments.createApartment(actor, apartmentInput(hotelId, type.id))
    const problem = await problems.createProblem(actor, { apartmentId: apartment.id, description: 'Ремонт' })
    const linked = await problems.createProblemTask(actor, problem.id, {
      assigneeId: actor.id, title: 'Ремонт', ownerCostEur: 25, assigneePayoutEur: 12
    })
    const taskId = linked.activeSolutionTask!.id
    const input = { taskId, taskDisposition: 'complete', resolutionComment: 'Готово' }
    const result = await problems.resolveProblem(actor, problem.id, input)
    expect(result).toMatchObject({
      resolutionComment: 'Готово', activeSolutionTask: null, resolvedById: actor.id,
      solutionTasks: [{ id: taskId, status: 'completed', completedAt: expect.any(Date), assigneePayoutEur: 12 }]
    })
    const retry = await problems.resolveProblem(actor, problem.id, input)
    expect(retry.expenses).toMatchObject([{ amountEur: 25 }])
  })

  it('leaves a problem open until the linked checklist is complete', async () => {
    const { actor, hotelId } = await fixture()
    const type = (await apartments.createApartmentType(actor, { name: 'Type', ...tariff }))!
    const apartment = await apartments.createApartment(actor, apartmentInput(hotelId, type.id))
    const problem = await problems.createProblem(actor, { apartmentId: apartment.id, description: 'Проверка' })
    const linked = await problems.createProblemTask(actor, problem.id, {
      assigneeId: actor.id, title: 'Проверка', checklist: [{ label: 'Кран', checked: false }]
    })
    const taskId = linked.activeSolutionTask!.id
    const input = { taskId, taskDisposition: 'complete' }
    await expect(problems.resolveProblem(actor, problem.id, input)).rejects.toMatchObject({ statusCode: 400 })
    expect(await problems.getProblem(actor, problem.id)).toMatchObject({ resolvedAt: null, activeSolutionTask: { status: 'open' } })
    await tasks.completeTask(actor, taskId, { checklist: [{ label: 'Кран', checked: true }], comment: 'Проверено' })
    expect(await problems.resolveProblem(actor, problem.id, input)).toMatchObject({
      solutionTasks: [{ status: 'completed', comment: 'Проверено' }]
    })
  })

  it('resolves a problem after a separate cash receipt and correction without booking a second receipt', async () => {
    const { actor, hotelId } = await fixture()
    const type = (await apartments.createApartmentType(actor, { name: 'Type', ...tariff }))!
    const apartment = await apartments.createApartment(actor, apartmentInput(hotelId, type.id))
    const problem = await problems.createProblem(actor, {
      apartmentId: apartment.id, description: 'Оплата', category: 'cash', expectedAmountEur: 50
    })
    const linked = await problems.createProblemTask(actor, problem.id, {
      assigneeId: actor.id, title: 'Оплата', category: 'cash', expectedAmountEur: 50, dueOn: null
    })
    const taskId = linked.activeSolutionTask!.id
    expect(linked.activeSolutionTask?.dueOn).toBeNull()
    const cash = await import('../server/modules/task/cash-task.service')
    await cash.collectCashTask(actor, taskId, { amountEur: 50 })
    await cash.receiveCashTask(actor, taskId, { amountEur: 50 })
    await cash.correctCashTask(actor, taskId, { amountEur: 49 })
    await expect(problems.resolveProblem(actor, problem.id, { taskId, taskDisposition: 'complete' })).rejects.toMatchObject({ statusCode: 409 })
    const current = await problems.getProblem(actor, problem.id)
    expect(current.activeSolutionTask).toBeNull()
    const closed = await problems.resolveProblem(actor, problem.id, { resolutionComment: '' })
    expect(closed).toMatchObject({ resolvedById: actor.id, resolvedAt: expect.any(Date) })
    expect(await problems.listProblems(actor, { status: 'open' })).toHaveLength(0)
    const entries = await db.query.financialEntries.findMany({ where: eq(tables.financialEntries.sourceId, taskId) })
    expect(entries).toMatchObject([{ type: 'cash_receipt', amountEur: -49 }])
  })

  it('keeps problem cash defaults independent from the assigned task and filters by problem type', async () => {
    const { actor, hotelId } = await fixture()
    const type = (await apartments.createApartmentType(actor, { name: 'Type', ...tariff }))!
    const apartment = await apartments.createApartment(actor, apartmentInput(hotelId, type.id))
    const problem = await problems.createProblem(actor, {
      apartmentId: apartment.id, description: 'Забрать оплату', category: 'cash', expectedAmountEur: 65.25
    })
    const linked = await problems.createProblemTask(actor, problem.id, {
      assigneeId: actor.id, title: 'Забрать остаток', category: 'cash', expectedAmountEur: 45.25,
      dueOn: '2026-12-20', reportIncluded: false
    })
    expect(linked).toMatchObject({ category: 'cash', expectedAmountEur: 65.25, activeSolutionTask: { category: 'cash' } })
    const taskId = linked.activeSolutionTask!.id
    const cash = await db.query.cashTaskDetails.findFirst({ where: eq(tables.cashTaskDetails.taskId, taskId) })
    expect(cash).toMatchObject({ expectedAmountEur: 45.25, reportIncluded: false, organizationId: actor.organizationId })
    expect(await problems.listProblems(actor, { category: 'cash' })).toHaveLength(1)
    const changed = await problems.updateProblem(actor, problem.id, { description: problem.description, category: 'general' })
    expect(changed).toMatchObject({ category: 'general', expectedAmountEur: null, activeSolutionTask: { category: 'cash' } })
    expect(await problems.listProblems(actor, { category: 'cash' })).toHaveLength(0)
    const input = { taskId, taskDisposition: 'complete', receivedAmountEur: 42 }
    await expect(problems.resolveProblem(actor, problem.id, input)).rejects.toMatchObject({ statusCode: 409 })
    const { collectCashTask } = await import('../server/modules/task/cash-task.service')
    await collectCashTask(actor, taskId, { amountEur: 43 })
    await expect(problems.resolveProblem(actor, problem.id, { taskDisposition: 'cancel' })).rejects.toMatchObject({ statusCode: 409 })
    await expect(problems.resolveProblem(actor, problem.id, { taskDisposition: 'complete' })).rejects.toMatchObject({ statusCode: 400 })
    const closed = await problems.resolveProblem(actor, problem.id, input)
    expect(closed).toMatchObject({ activeSolutionTask: null, resolvedById: actor.id, solutionTasks: [{ status: 'completed' }] })
    const entries = await db.query.financialEntries.findMany({ where: eq(tables.financialEntries.sourceId, taskId) })
    expect(entries).toMatchObject([{ type: 'cash_receipt', amountEur: -42, visibility: 'administrator' }])
  })

  it('preserves grouped work snapshots in both task entry points and checks all groups before completion', async () => {
    const { actor, hotelId } = await fixture()
    const type = (await apartments.createApartmentType(actor, { name: 'Type', ...tariff }))!
    const apartment = await apartments.createApartment(actor, apartmentInput(hotelId, type.id))
    const template = (await library.createChecklistTemplate(actor, {
      name: 'Детали', entries: [{ name: 'Кухня', items: ['Пол'] }, { name: 'Санузел', items: ['Пол'] }]
    }))!
    const checklist = buildCleaningChecklist(template.entries)
    const task = await tasks.createTask(actor, { apartmentId: apartment.id, title: 'Задача', checklist })
    const problem = await problems.createProblem(actor, { apartmentId: apartment.id, description: 'Проблема' })
    const linked = await problems.createProblemTask(actor, problem.id, { assigneeId: actor.id, title: 'Задача из проблемы', checklist })
    expect(linked.solutionTasks).toEqual(expect.arrayContaining([expect.objectContaining({ checklist })]))
    await library.updateChecklistTemplate(actor, template.id, { name: 'Детали', entries: ['Новое правило'] })
    await expect(tasks.completeTask(actor, task.id, { checklist: [{ ...checklist[0]!, checked: true }] })).rejects.toMatchObject({ statusCode: 400 })
    const partial = [{ ...checklist[0]!, checked: true }, checklist[1]!]
    await tasks.saveTaskProgress(actor, task.id, { checklist: partial })
    await expect(tasks.updateTask(actor, task.id, {
      checklist: [...checklist, { label: 'Новая проверка', checked: false }],
      expectedChecklist: checklist
    })).rejects.toMatchObject({ statusCode: 409 })
    await expect(tasks.updateTask(actor, task.id, { title: 'Новое название' })).resolves.toMatchObject({ checklist: partial })
    const completed = checklist.map(item => ({ ...item, checked: true }))
    await expect(tasks.completeTask(actor, task.id, { checklist: completed })).resolves.toMatchObject({ checklist: completed, status: 'resolved' })
  })
})
