import { taskExpenseTotal, type TaskExpense } from '@contracts/expense'
import type { Connection } from '../auth/email-reservation'
import { insertTask } from './insert-task'
import { and, desc, eq, inArray, lt, notInArray, or } from 'drizzle-orm'
import { taskCompletionInputSchema, taskCreateInputSchema, taskUpdateSchema, taskWorkProgressInputSchema, type WorkListQuery } from '@contracts/crm'
import { requireRole, requireWorkSectionAccess, type Actor } from '../../infrastructure/auth/actor'
import { writeAuditLog } from '../../infrastructure/audit/log'
import { db } from '../../infrastructure/database/client'
import { apartments, cashTaskDetails, cleaningProblems, financialEntries, inventoryMovements, tasks, users } from '../../infrastructure/database/schema'
import { administratorsForOrganization, notifyUsers } from '../../infrastructure/notification/publish'
import { createFinancialEntry } from '../finance/finance.service'
import { deleteWorkRecord } from '../work/work-record.service'
import { canBeWorkAssignee, canChangeTaskApartment } from '../work/work-policy'
import { groupedChecklistChanged } from '../cleaning/checklist-template'
import { serializeApartment } from '../apartment/apartment-view'
import { publishTaskChange } from './task-events'

async function syncTaskProblem(actor: Actor, task: { id: string, apartmentId: string, createdById: string, hasProblem: boolean, problemDescription: string, problemDetails: string }, data: { hasProblem: boolean, problemDescription: string, problemDetails?: string }) {
  const existing = await db.query.cleaningProblems.findFirst({ where: and(eq(cleaningProblems.sourceTaskId, task.id), eq(cleaningProblems.organizationId, actor.organizationId)) })
  if (data.hasProblem && data.problemDescription.trim()) {
    if (existing) {
      await db.update(cleaningProblems).set({ description: data.problemDescription.trim(), ...(data.problemDetails === undefined ? {} : { details: data.problemDetails }), updatedAt: new Date() }).where(eq(cleaningProblems.id, existing.id))
      return existing.id
    }
    const [created] = await db.insert(cleaningProblems).values({ organizationId: actor.organizationId, apartmentId: task.apartmentId, sourceTaskId: task.id, description: data.problemDescription.trim(), details: data.problemDetails ?? '', createdById: task.createdById }).returning({ id: cleaningProblems.id })
    return created!.id
  }
  if (existing) {
    const [expenses, solutionTasks] = await Promise.all([
      db.select({ id: financialEntries.id }).from(financialEntries).where(eq(financialEntries.problemId, existing.id)).limit(1),
      db.select({ id: tasks.id }).from(tasks).where(eq(tasks.problemId, existing.id)).limit(1)
    ])
    if (expenses.length || solutionTasks.length) {
      await db.update(cleaningProblems).set({ deletionRequestedAt: new Date(), deletionRequestedById: actor.id, updatedAt: new Date() }).where(eq(cleaningProblems.id, existing.id))
      await notifyUsers({ organizationId: actor.organizationId, userIds: await administratorsForOrganization(actor.organizationId), type: 'problem', eventKey: 'problem_deletion_requested', title: 'Запрошено удаление проблемы', body: existing.description, href: `/problems?problemId=${existing.id}` })
      return existing.id
    }
    await db.delete(cleaningProblems).where(eq(cleaningProblems.id, existing.id))
  }
  return null
}

function taskCursor(value: string | undefined) {
  if (!value) return null
  const separator = value.lastIndexOf('|')
  const updatedAt = new Date(value.slice(0, separator))
  const id = value.slice(separator + 1)
  if (separator < 0 || Number.isNaN(updatedAt.getTime()) || !id.match(/^[0-9a-f-]{36}$/i)) {
    throw createError({ statusCode: 400, statusMessage: 'Некорректный курсор' })
  }
  return { updatedAt, id }
}

export async function listTasks(actor: Actor, query: WorkListQuery = { view: 'all', limit: 50 }) {
  requireWorkSectionAccess(actor)
  const criteria = [eq(tasks.organizationId, actor.organizationId)]
  if (!actor.roles.includes('administrator')) criteria.push(eq(tasks.assigneeId, actor.id))
  if (query.view === 'operational') criteria.push(notInArray(tasks.status, ['completed', 'canceled']))
  if (query.view === 'history') {
    criteria.push(inArray(tasks.status, ['completed', 'canceled']))
    const cursor = taskCursor(query.cursor)
    if (cursor) criteria.push(or(lt(tasks.updatedAt, cursor.updatedAt), and(eq(tasks.updatedAt, cursor.updatedAt), lt(tasks.id, cursor.id)))!)
  }
  const rows = await db.query.tasks.findMany({
    where: and(...criteria),
    with: { apartment: { with: { hotel: true, managerAssignments: { with: { manager: { columns: { id: true, name: true } } } } } }, assignee: { columns: { id: true, name: true } }, cash: true },
    orderBy: query.view === 'history' ? [desc(tasks.updatedAt), desc(tasks.id)] : (tasks, { asc }) => [asc(tasks.dueOn)],
    limit: query.view === 'history' ? query.limit + 1 : undefined
  })
  const hasNextPage = query.view === 'history' && rows.length > query.limit
  const page = hasNextPage ? rows.slice(0, query.limit) : rows
  // Closed tasks reflect subsequent edits and deletions from the expenses register.
  const closed = page.filter(task => task.status === 'completed' && task.expenses !== null)
  if (closed.length) {
    const lines = await db.select({
      taskId: financialEntries.taskId,
      amountEur: financialEntries.amountEur, description: financialEntries.description, occurredOn: financialEntries.occurredOn
    }).from(financialEntries).where(and(eq(financialEntries.organizationId, actor.organizationId),
      inArray(financialEntries.taskId, closed.map(task => task.id)))).orderBy(desc(financialEntries.occurredOn))
    const byTask = new Map<string, TaskExpense[]>()
    for (const { taskId, ...line } of lines) {
      if (!taskId) continue
      const items = byTask.get(taskId) ?? []
      items.push({ ...line, category: 'task' })
      byTask.set(taskId, items)
    }
    for (const task of closed) {
      task.expenses = byTask.get(task.id) ?? []
      task.ownerCostEur = taskExpenseTotal(task.expenses)
    }
  }
  const serialized = page.map(task => ({ ...task, apartment: serializeApartment(task.apartment) }))
  if (query.view !== 'history') return serialized
  const last = page.at(-1)
  return { items: serialized, nextCursor: hasNextPage && last ? `${last.updatedAt.toISOString()}|${last.id}` : null }
}

export async function createTask(actor: Actor, input: unknown) {
  requireRole(actor, 'administrator')
  const data = taskCreateInputSchema.parse(input)
  if (data.assigneeId) {
    const assignee = await db.query.users.findFirst({ where: and(eq(users.id, data.assigneeId), eq(users.organizationId, actor.organizationId), eq(users.status, 'active'), eq(users.isSuperuser, false)) })
    if (!assignee || !canBeWorkAssignee(assignee.roles)) throw createError({ statusCode: 400, statusMessage: 'Исполнитель должен быть активным исполнителем, специалистом или администратором' })
  }
  const task = await insertTask({ ...data, organizationId: actor.organizationId, createdById: actor.id })
  await publishTaskChange({ actor, taskId: task.id, assigneeIds: [task.assigneeId], reason: 'created' })
  if (data.assigneeId) await notifyUsers({ organizationId: actor.organizationId, userIds: [data.assigneeId], type: 'work_assigned', eventKey: 'task_assigned', title: 'Назначена задача', body: task.title, href: `/tasks/${task.id}` })
  return task
}

function taskCosts(task: typeof tasks.$inferSelect, data: { expenses?: TaskExpense[] | null; ownerCostEur?: number }) {
  const expenses = data.expenses ?? task.expenses
  if (expenses && task.category === 'cash') throw createError({ statusCode: 400, statusMessage: 'Для наличных расходы недоступны' })
  return { expenses, ownerCostEur: expenses ? taskExpenseTotal(expenses) : data.ownerCostEur ?? task.ownerCostEur }
}

export async function completeTask(actor: Actor, taskId: string, input: unknown) {
  requireRole(actor, 'administrator', 'cleaner', 'specialist')
  const data = taskCompletionInputSchema.parse(input)
  const task = await db.query.tasks.findFirst({ where: and(eq(tasks.id, taskId), eq(tasks.organizationId, actor.organizationId)) })
  if (!task) throw createError({ statusCode: 404, statusMessage: 'Задача не найдена' })
  if (task.category === 'cash') throw createError({ statusCode: 409, statusMessage: 'Для наличных используйте действие «Наличные забраны»' })
  if (!['open', 'in_progress'].includes(task.status)) throw createError({ statusCode: 409, statusMessage: 'Задачу нельзя завершить в текущем статусе' })
  if (!actor.roles.includes('administrator') && task.assigneeId !== actor.id) throw createError({ statusCode: 403, statusMessage: 'Задача не назначена вам' })
  const completeChecklist = task.checklist.every(required => data.checklist.some(item => item.label === required.label && item.checked))
  if (!completeChecklist || groupedChecklistChanged(data.checklist, task.checklist) || data.checklist.some(item => !item.checked)) throw createError({ statusCode: 400, statusMessage: 'Завершите обязательный чек-лист' })
  const { expenses, ownerCostEur } = taskCosts(task, data)
  const [updated] = await db.update(tasks).set({ status: 'resolved', checklist: data.checklist, comment: data.comment, hasProblem: data.hasProblem, problemDescription: data.problemDescription, ...(data.problemDetails === undefined ? {} : { problemDetails: data.problemDetails }), expenses, ownerCostEur, updatedAt: new Date() }).where(and(eq(tasks.id, taskId), eq(tasks.organizationId, actor.organizationId), eq(tasks.status, task.status), actor.roles.includes('administrator') ? undefined : eq(tasks.assigneeId, actor.id))).returning()
  if (!updated) throw createError({ statusCode: 409, statusMessage: 'Задача изменилась. Откройте её заново' })
  await writeAuditLog({ organizationId: actor.organizationId, actorId: actor.id, action: 'task.resolved', entityType: 'task', entityId: taskId })
  const problemId = await syncTaskProblem(actor, task, data)
  await publishTaskChange({ actor, taskId, assigneeIds: [updated?.assigneeId], reason: 'resolved' })
  if (task.problemId) {
    const administrators = await administratorsForOrganization(actor.organizationId)
    await notifyUsers({ organizationId: actor.organizationId, userIds: administrators.filter(id => id !== actor.id), type: 'task_resolved', eventKey: 'task_resolved', title: 'Задача ожидает проверки', body: task.title, href: `/tasks/${taskId}` })
  } else if (problemId) {
    await notifyUsers({ organizationId: actor.organizationId, userIds: await administratorsForOrganization(actor.organizationId), type: 'problem', eventKey: 'problem_created', title: 'Проблема в задаче', body: data.problemDescription, href: `/problems?problemId=${problemId}` })
  }
  return updated
}

export async function finalizeTask(
  tx: Connection, actor: Actor, task: typeof tasks.$inferSelect,
  data: Pick<typeof tasks.$inferSelect, 'checklist' | 'comment' | 'hasProblem' | 'problemDescription'> & { problemDetails?: string, ownerCostEur?: number, expenses?: TaskExpense[] | null }
) {
  requireRole(actor, 'administrator')
  if (task.category !== 'general' || !['open', 'in_progress', 'resolved'].includes(task.status)) {
    throw createError({ statusCode: 409, statusMessage: 'Задачу нельзя завершить' })
  }
  const completeChecklist = task.checklist.every(required => data.checklist.some(item => item.label === required.label && item.checked))
  if (!completeChecklist || groupedChecklistChanged(data.checklist, task.checklist) || data.checklist.some(item => !item.checked)) throw createError({ statusCode: 400, statusMessage: 'Завершите обязательный чек-лист' })
  const taskId = task.id
  const { expenses, ownerCostEur } = taskCosts(task, data)
  const now = new Date()
  const [completed] = await tx.update(tasks).set({
    status: 'completed', checklist: data.checklist, comment: data.comment, hasProblem: data.hasProblem,
    problemDescription: data.problemDescription, problemDetails: data.problemDetails, expenses, ownerCostEur,
    completedAt: now, updatedAt: now
  }).where(and(eq(tasks.organizationId, actor.organizationId), eq(tasks.id, taskId), eq(tasks.status, task.status))).returning()
  if (!completed) throw createError({ statusCode: 409, statusMessage: 'Статус задачи изменился' })
  if (expenses) {
    for (const expense of expenses) {
      await createFinancialEntry({
        organizationId: actor.organizationId, apartmentId: task.apartmentId, taskId,
        type: 'manual_expense', expenseCategory: 'task', visibility: 'manager',
        amountEur: expense.amountEur, occurredOn: expense.occurredOn, description: expense.description,
        sourceType: 'task_expense', sourceId: crypto.randomUUID(), problemId: task.problemId, createdById: actor.id
      }, tx as unknown as typeof db)
    }
  } else if (ownerCostEur > 0) await createFinancialEntry({ organizationId: actor.organizationId, apartmentId: task.apartmentId, type: 'task_charge', visibility: 'manager', amountEur: ownerCostEur, occurredOn: new Date().toISOString().slice(0, 10), description: task.title, sourceType: 'task', sourceId: taskId, problemId: task.problemId ?? null, createdById: actor.id }, tx as unknown as typeof db)
  return completed
}

export async function closeTask(actor: Actor, taskId: string, input: unknown) {
  requireRole(actor, 'administrator')
  const data = taskCompletionInputSchema.parse(input)
  const task = await db.query.tasks.findFirst({ where: and(eq(tasks.id, taskId), eq(tasks.organizationId, actor.organizationId)) })
  if (!task) throw createError({ statusCode: 404, statusMessage: 'Задача не найдена' })
  if (task.category === 'cash') throw createError({ statusCode: 409, statusMessage: 'Для наличных используйте действие «Наличные получены»' })
  if (task.status !== 'resolved') throw createError({ statusCode: 409, statusMessage: 'Закрыть можно только решенную задачу' })
  const updated = await db.transaction(tx => finalizeTask(tx, actor, task, data))
  await syncTaskProblem(actor, task, data)
  await writeAuditLog({ organizationId: actor.organizationId, actorId: actor.id, action: 'task.closed', entityType: 'task', entityId: taskId })
  await publishTaskChange({ actor, taskId, assigneeIds: [updated?.assigneeId], reason: 'completed' })
  return updated
}

export async function returnTaskToWork(actor: Actor, taskId: string) {
  requireRole(actor, 'administrator')
  const task = await db.query.tasks.findFirst({ where: and(eq(tasks.id, taskId), eq(tasks.organizationId, actor.organizationId)) })
  if (!task) throw createError({ statusCode: 404, statusMessage: 'Задача не найдена' })
  if (task.status !== 'resolved') throw createError({ statusCode: 409, statusMessage: 'Вернуть в работу можно только решенную задачу' })
  const [updated] = await db.update(tasks).set({ status: 'in_progress', updatedAt: new Date() }).where(eq(tasks.id, taskId)).returning()
  await writeAuditLog({ organizationId: actor.organizationId, actorId: actor.id, action: 'task.returned_to_work', entityType: 'task', entityId: taskId })
  await publishTaskChange({ actor, taskId, assigneeIds: [updated?.assigneeId], reason: 'returned' })
  if (task.assigneeId && task.assigneeId !== actor.id) await notifyUsers({ organizationId: actor.organizationId, userIds: [task.assigneeId], type: 'task_returned', eventKey: 'task_returned', title: 'Задача возвращена в работу', body: task.title, href: `/tasks/${taskId}` })
  return updated
}

export async function saveTaskProgress(actor: Actor, taskId: string, input: unknown) {
  requireRole(actor, 'administrator', 'cleaner', 'specialist')
  const data = taskWorkProgressInputSchema.parse(input)
  const task = await db.query.tasks.findFirst({ where: and(eq(tasks.id, taskId), eq(tasks.organizationId, actor.organizationId)) })
  if (!task) throw createError({ statusCode: 404, statusMessage: 'Задача не найдена' })
  if (['completed', 'canceled'].includes(task.status) || (task.status === 'resolved' && !actor.roles.includes('administrator'))) throw createError({ statusCode: 409, statusMessage: 'Решенную, закрытую или отмененную задачу нельзя изменить' })
  if (!actor.roles.includes('administrator') && task.assigneeId !== actor.id) throw createError({ statusCode: 403, statusMessage: 'Задача не назначена вам' })
  if (groupedChecklistChanged(data.checklist, task.checklist)) {
    throw createError({ statusCode: 409, statusMessage: 'Чек-лист задачи изменился. Откройте её заново' })
  }
  const [updated] = await db.update(tasks).set({ checklist: data.checklist, comment: data.comment, hasProblem: data.hasProblem, problemDescription: data.problemDescription, ...(data.problemDetails === undefined ? {} : { problemDetails: data.problemDetails }), ...taskCosts(task, data), updatedAt: new Date() }).where(and(eq(tasks.id, taskId), eq(tasks.organizationId, actor.organizationId), eq(tasks.status, task.status), actor.roles.includes('administrator') ? undefined : eq(tasks.assigneeId, actor.id))).returning()
  if (!updated) throw createError({ statusCode: 409, statusMessage: 'Задача изменилась. Откройте её заново' })
  await syncTaskProblem(actor, task, data)
  await writeAuditLog({ organizationId: actor.organizationId, actorId: actor.id, action: 'task.progress_saved', entityType: 'task', entityId: taskId })
  await publishTaskChange({ actor, taskId, assigneeIds: [updated?.assigneeId], reason: 'progress' })
  return updated
}

export async function updateTask(actor: Actor, taskId: string, input: unknown) {
  requireRole(actor, 'administrator')
  const { expectedChecklist, ...data } = taskUpdateSchema.parse(input)
  const task = await db.query.tasks.findFirst({ where: and(eq(tasks.id, taskId), eq(tasks.organizationId, actor.organizationId)), with: { apartment: true } })
  if (!task) throw createError({ statusCode: 404, statusMessage: 'Задача не найдена' })
  if (['completed', 'canceled'].includes(task.status)) throw createError({ statusCode: 409, statusMessage: 'Закрытую или отмененную задачу нельзя изменить' })
  if (data.status && data.status !== 'canceled') throw createError({ statusCode: 400, statusMessage: 'Для начала и завершения задачи используйте отдельные действия' })
  if (data.apartmentId && data.apartmentId !== task.apartmentId) {
    const usage = await db.query.inventoryMovements.findFirst({ where: and(eq(inventoryMovements.sourceType, 'task'), eq(inventoryMovements.sourceId, taskId)) })
    if (!canChangeTaskApartment(task.status, Boolean(usage))) {
      const statusMessage = task.status !== 'open' ? 'Апартамент можно изменить только у открытой задачи' : 'Апартамент нельзя изменить после списания расходников'
      throw createError({ statusCode: 409, statusMessage })
    }
    const apartment = await db.query.apartments.findFirst({ where: and(eq(apartments.id, data.apartmentId), eq(apartments.organizationId, actor.organizationId)) })
    if (!apartment) throw createError({ statusCode: 400, statusMessage: 'Апартамент не найден' })
  }
  if (data.assigneeId) {
    const assignee = await db.query.users.findFirst({ where: and(eq(users.id, data.assigneeId), eq(users.organizationId, actor.organizationId), eq(users.status, 'active'), eq(users.isSuperuser, false)) })
    if (!assignee || !canBeWorkAssignee(assignee.roles)) throw createError({ statusCode: 400, statusMessage: 'Исполнитель должен быть активным исполнителем, специалистом или администратором' })
  }
  if (task.expenses && data.ownerCostEur !== undefined) delete data.ownerCostEur
  const beforeChecklist = data.checklist && expectedChecklist
  const [updated] = await db.update(tasks).set({ ...data, updatedAt: new Date() }).where(and(
    eq(tasks.id, taskId), eq(tasks.organizationId, actor.organizationId), eq(tasks.status, task.status),
    beforeChecklist ? eq(tasks.checklist, beforeChecklist) : undefined
  )).returning()
  if (!updated) throw createError({ statusCode: 409, statusMessage: 'Задача изменилась. Откройте её заново' })
  await publishTaskChange({ actor, taskId, assigneeIds: [task.assigneeId, updated.assigneeId], reason: 'updated' })
  if (data.assigneeId && data.assigneeId !== task.assigneeId) await notifyUsers({ organizationId: actor.organizationId, userIds: [data.assigneeId], type: 'work_assigned', eventKey: 'task_assigned', title: 'Назначена задача', body: updated.title, href: `/tasks/${taskId}` })
  if (data.status === 'canceled' && task.assigneeId) await notifyUsers({ organizationId: actor.organizationId, userIds: [task.assigneeId], type: 'work_canceled', eventKey: 'task_canceled', title: 'Задача отменена', body: updated.title, href: `/tasks/${taskId}` })
  return updated
}

export async function deleteTask(actor: Actor, taskId: string) {
  requireRole(actor, 'administrator')
  const task = await db.query.tasks.findFirst({ where: and(eq(tasks.id, taskId), eq(tasks.organizationId, actor.organizationId)) })
  if (!task) throw createError({ statusCode: 404, statusMessage: 'Задача не найдена' })
  if (task.category === 'cash') {
    const cash = await db.query.cashTaskDetails.findFirst({ where: eq(cashTaskDetails.taskId, taskId) })
    if (cash?.collectedAt) throw createError({ statusCode: 409, statusMessage: 'После получения наличных задачу нельзя удалить' })
  }
  await deleteWorkRecord(actor.organizationId, 'task', taskId)
  await writeAuditLog({ organizationId: actor.organizationId, actorId: actor.id, action: 'task.deleted', entityType: 'task', entityId: taskId })
  await publishTaskChange({ actor, taskId, assigneeIds: [task.assigneeId], reason: 'deleted' })
  return { ok: true }
}

export async function startTask(actor: Actor, taskId: string) {
  requireRole(actor, 'administrator', 'cleaner', 'specialist')
  const task = await db.query.tasks.findFirst({ where: and(eq(tasks.id, taskId), eq(tasks.organizationId, actor.organizationId)) })
  if (!task || (!actor.roles.includes('administrator') && task.assigneeId !== actor.id)) throw createError({ statusCode: 404, statusMessage: 'Задача не найдена' })
  if (!['open', 'in_progress'].includes(task.status)) throw createError({ statusCode: 409, statusMessage: 'Задачу нельзя начать в текущем статусе' })
  const updated = (await db.update(tasks).set({ status: 'in_progress', updatedAt: new Date() }).where(eq(tasks.id, taskId)).returning())[0]
  await publishTaskChange({ actor, taskId, assigneeIds: [updated?.assigneeId], reason: 'started' })
  return updated
}
