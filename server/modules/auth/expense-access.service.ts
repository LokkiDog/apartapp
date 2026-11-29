import { and, eq, inArray, ne, sql } from 'drizzle-orm'
import { requireRole, type Actor } from '../../infrastructure/auth/actor'
import { db } from '../../infrastructure/database/client'
import { apartments, users } from '../../infrastructure/database/schema'
import { auditLogs } from '../../infrastructure/database/schema'
import { expenseAccessSettingsSchema } from '@contracts/expense'

export async function setExpenseAccess(actor: Actor, userId: string, expensesEnabled: boolean, expenseApartmentIds?: string[] | null) {
  requireRole(actor, 'administrator')
  const data = expenseAccessSettingsSchema.parse({ expensesEnabled, expenseApartmentIds })
  return db.transaction(async tx => {
    const [member] = await tx.select({ expenseApartmentIds: users.expenseApartmentIds }).from(users).where(and(
      eq(users.id, userId), eq(users.organizationId, actor.organizationId),
      eq(users.isSuperuser, false), ne(users.status, 'archived'),
      sql`'specialist' = ANY(${users.roles})`
    )).for('update')
    if (!member) throw createError({ statusCode: 404, statusMessage: 'Специалист не найден' })
    const scope = data.expenseApartmentIds === undefined ? member.expenseApartmentIds : data.expenseApartmentIds === null ? null : [...new Set(data.expenseApartmentIds)]
    if (expensesEnabled && scope?.length === 0) throw createError({ statusCode: 400, statusMessage: 'Выберите хотя бы один апартамент' })
    if (scope?.length) {
      const allowed = await tx.select({ id: apartments.id }).from(apartments).where(and(eq(apartments.organizationId, actor.organizationId), inArray(apartments.id, scope)))
      if (allowed.length !== scope.length) throw createError({ statusCode: 400, statusMessage: 'Выберите апартаменты своей организации' })
    }
    const [updated] = await tx.update(users).set({ expensesEnabled, expenseApartmentIds: scope, updatedAt: new Date() })
      .where(and(eq(users.id, userId), eq(users.organizationId, actor.organizationId)))
      .returning({ id: users.id, expensesEnabled: users.expensesEnabled, expenseApartmentIds: users.expenseApartmentIds })
    await tx.insert(auditLogs).values({ organizationId: actor.organizationId, actorId: actor.id, action: 'user.expenses_access_updated', entityType: 'user', entityId: userId, payload: { expensesEnabled, expenseApartmentIds: scope } })
    return updated!
  })
}
