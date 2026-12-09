import { and, asc, desc, eq, inArray, or } from 'drizzle-orm'
import { db } from '../../infrastructure/database/client'
import { apartments, attachments, cleaningAssignments, cleaningInventoryReports, cleaningProblems, cleanings, financialEntries, inventoryLots, inventoryMovements, tasks } from '../../infrastructure/database/schema'
import { fileStorage } from '../../infrastructure/storage/local'
import { restoredInventoryLot } from './work-policy'
import { calculateFifoUsage } from '../inventory/fifo'
import type { Connection } from '../auth/email-reservation'

export type WorkKind = 'cleaning' | 'task'

export async function deleteWorkRecord(organizationId: string, kind: WorkKind, workId: string, options: { deleteProblems?: boolean } = {}) {
  const sourceProblemIds = kind === 'task' ? (await db.select({ id: cleaningProblems.id }).from(cleaningProblems).where(and(eq(cleaningProblems.organizationId, organizationId), eq(cleaningProblems.sourceTaskId, workId)))).map(problem => problem.id) : []
  const cleaningProblemIds = options.deleteProblems && kind === 'cleaning' ? (await db.select({ id: cleaningProblems.id }).from(cleaningProblems).where(and(eq(cleaningProblems.organizationId, organizationId), eq(cleaningProblems.cleaningId, workId)))).map(problem => problem.id) : []
  const cascadingProblemIds = [...sourceProblemIds, ...cleaningProblemIds]
  if (cascadingProblemIds.length) {
    const solutionTasks = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.organizationId, organizationId), inArray(tasks.problemId, cascadingProblemIds)))
    for (const task of solutionTasks) await deleteWorkRecord(organizationId, 'task', task.id)
  }
  const storageKeys = await db.transaction(tx => deleteWorkRecordData(tx, organizationId, kind, workId, { ...options, sourceProblemIds }))
  await removeWorkRecordFiles(storageKeys)
}

export async function deleteWorkRecordData(tx: Connection, organizationId: string, kind: WorkKind, workId: string, options: { deleteProblems?: boolean; sourceProblemIds?: string[] } = {}) {
  const { sourceProblemIds = [] } = options
  const work = kind === 'cleaning' ? cleanings : tasks
  const [current] = await tx.select({ id: work.id }).from(work)
    .where(and(eq(work.organizationId, organizationId), eq(work.id, workId))).for('update')
  if (!current) return []
  const movements = await tx.select({
    id: inventoryMovements.id,
    apartmentId: inventoryMovements.apartmentId,
    consumableId: inventoryMovements.consumableId,
    type: inventoryMovements.type,
    quantity: inventoryMovements.quantity,
    totalCostEur: inventoryMovements.totalCostEur,
    createdAt: inventoryMovements.createdAt
  }).from(inventoryMovements).where(and(
    eq(inventoryMovements.sourceType, kind),
    eq(inventoryMovements.sourceId, workId),
    inArray(inventoryMovements.apartmentId, tx.select({ id: apartments.id }).from(apartments).where(eq(apartments.organizationId, organizationId)))
  )).orderBy(desc(inventoryMovements.createdAt))

  for (const movement of movements) {
    if (movement.type === 'usage' || movement.type === 'adjustment_out') {
      await tx.insert(inventoryLots).values({ ...restoredInventoryLot(movement), unitCostEur: movement.type === 'adjustment_out' ? 0 : restoredInventoryLot(movement).unitCostEur })
    } else if (movement.type === 'adjustment_in') {
      const lots = await tx.query.inventoryLots.findMany({ where: and(eq(inventoryLots.apartmentId, movement.apartmentId), eq(inventoryLots.consumableId, movement.consumableId)), orderBy: [asc(inventoryLots.receivedAt)] })
      const fifo = calculateFifoUsage(lots, movement.quantity)
      for (const allocation of fifo.allocations) await tx.update(inventoryLots).set({ remainingQuantity: allocation.remainingQuantity }).where(eq(inventoryLots.id, allocation.lotId))
    }
  }

  const financeConditions = [and(eq(financialEntries.sourceType, kind), eq(financialEntries.sourceId, workId))]
  if (movements.length) {
    financeConditions.push(and(
      eq(financialEntries.sourceType, 'inventory_movement'),
      inArray(financialEntries.sourceId, movements.map(movement => movement.id))
    ))
  }
  await tx.delete(financialEntries).where(and(or(...financeConditions), eq(financialEntries.organizationId, organizationId)))

  const problemIds = kind === 'cleaning' ? (await tx.select({ id: cleaningProblems.id }).from(cleaningProblems).where(and(eq(cleaningProblems.organizationId, organizationId), eq(cleaningProblems.cleaningId, workId)))).map(problem => problem.id) : sourceProblemIds
  const attachmentConditions = [and(eq(attachments.entityType, kind), eq(attachments.entityId, workId))]
  if ((options.deleteProblems || kind === 'task') && problemIds.length) attachmentConditions.push(and(eq(attachments.entityType, 'cleaning_problem'), inArray(attachments.entityId, problemIds)))
  const attachmentWhere = and(or(...attachmentConditions), eq(attachments.organizationId, organizationId))
  const linkedAttachments = await tx.select({ storageKey: attachments.storageKey }).from(attachments).where(attachmentWhere)
  await tx.delete(attachments).where(attachmentWhere)
  if (movements.length) await tx.delete(inventoryMovements).where(inArray(inventoryMovements.id, movements.map(movement => movement.id)))
  if (kind === 'cleaning') {
    if (options.deleteProblems && problemIds.length) await tx.delete(cleaningProblems).where(inArray(cleaningProblems.id, problemIds))
    await tx.delete(cleaningInventoryReports).where(and(eq(cleaningInventoryReports.organizationId, organizationId), eq(cleaningInventoryReports.cleaningId, workId)))
    await tx.delete(cleaningAssignments).where(eq(cleaningAssignments.cleaningId, workId))
    await tx.delete(cleanings).where(and(eq(cleanings.id, workId), eq(cleanings.organizationId, organizationId)))
  } else {
    if (sourceProblemIds.length) await tx.delete(cleaningProblems).where(inArray(cleaningProblems.id, sourceProblemIds))
    await tx.delete(tasks).where(and(eq(tasks.organizationId, organizationId), eq(tasks.id, workId)))
  }
  return linkedAttachments.map(attachment => attachment.storageKey)
}

export async function removeWorkRecordFiles(storageKeys: string[]) {
  await Promise.allSettled(storageKeys.map(storageKey => fileStorage.remove(storageKey)))
}
