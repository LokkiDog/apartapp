import { and, eq, max, ne, sql } from 'drizzle-orm'
import { createError } from 'h3'
import { isApartmentOwnerEligible, type UserRole } from '@contracts/crm'
import type { UserSettings } from '@contracts/user-settings'
import { requireRole, type Actor } from '../../infrastructure/auth/actor'
import { db } from '../../infrastructure/database/client'
import { apartmentManagers, auditLogs, authTokens, users } from '../../infrastructure/database/schema'
import { invitationResendAvailableAt } from './invitation-cooldown'

export async function getUserSettings(actor: Actor, userId: string): Promise<UserSettings> {
  requireRole(actor, 'administrator')
  const member = await db.query.users.findFirst({
    where: and(eq(users.organizationId, actor.organizationId), eq(users.id, userId)),
    columns: {
      id: true, name: true, email: true, roles: true, status: true, isSuperuser: true,
      isVika: true, expensesEnabled: true, expenseApartmentIds: true
    }
  })
  if (!member) throw createError({ statusCode: 404 })

  let availableAt: string | null = null
  if (member.status === 'invited') {
    const [invitation] = await db.select({ sentAt: max(authTokens.createdAt) }).from(authTokens)
      .where(and(eq(authTokens.userId, member.id), eq(authTokens.type, 'invitation')))
    if (invitation?.sentAt) availableAt = invitationResendAvailableAt(invitation.sentAt).toISOString()
  }
  return { ...member, isVika: actor.vikaEnabled === true && member.isVika, invitationResendAvailableAt: availableAt }
}

export async function updateUserName(actor: Actor, userId: string, name: string) {
  requireRole(actor, 'administrator')
  return db.transaction(async tx => {
    const [member] = await tx.update(users).set({ name, updatedAt: new Date() }).where(and(
      eq(users.organizationId, actor.organizationId),
      eq(users.id, userId),
      eq(users.isSuperuser, false),
      ne(users.status, 'archived')
    )).returning({ name: users.name })
    if (!member) throw createError({ statusCode: 404 })

    await tx.insert(auditLogs).values({
      organizationId: actor.organizationId, actorId: actor.id, action: 'user.name_updated',
      entityType: 'user', entityId: userId
    })
    return member
  })
}

export async function updateUserRole(actor: Actor, userId: string, role: UserRole) {
  requireRole(actor, 'administrator')
  if (actor.id === userId) throw createError({ statusCode: 403, statusMessage: 'Нельзя изменить собственную роль' })

  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${actor.organizationId}))`)
    const organizationScope = eq(users.organizationId, actor.organizationId)
    const activeAdministrators = and(
      organizationScope, eq(users.status, 'active'), sql`'administrator' = ANY(${users.roles})`
    )
    if (!actor.isSuperuser) {
      const administrator = await tx.query.users.findFirst({
        where: and(activeAdministrators, eq(users.id, actor.id)), columns: { id: true }
      })
      if (!administrator) throw createError({ statusCode: 403, statusMessage: 'Недостаточно прав' })
    }

    const target = and(organizationScope, eq(users.id, userId))
    const [member] = await tx.select({
      roles: users.roles, status: users.status, isSuperuser: users.isSuperuser, isVika: users.isVika
    }).from(users).where(target).for('update')
    if (!member || member.status === 'archived') throw createError({ statusCode: 404 })
    if (member.isSuperuser) throw createError({ statusCode: 403, statusMessage: 'Системная учётная запись защищена' })

    const roles = [role]
    const canOwnApartments = isApartmentOwnerEligible(roles)
    const isVika = member.isVika && canOwnApartments
    if (member.roles.length === 1 && member.roles[0] === role) return { roles, isVika: member.isVika }

    if (member.status === 'active' && member.roles.includes('administrator') && role !== 'administrator') {
      const remainingAdministrator = await tx.query.users.findFirst({
        where: and(activeAdministrators, ne(users.id, userId), eq(users.isSuperuser, false)),
        columns: { id: true }
      })
      if (!remainingAdministrator) {
        throw createError({ statusCode: 409, data: { code: 'LAST_ACTIVE_ADMINISTRATOR' } })
      }
    }

    await tx.update(users).set({ roles, isVika, updatedAt: new Date() }).where(target)
    const removedAssignments = canOwnApartments ? [] : await tx.delete(apartmentManagers).where(and(
      eq(apartmentManagers.organizationId, actor.organizationId), eq(apartmentManagers.userId, userId)
    )).returning({ apartmentId: apartmentManagers.apartmentId })
    await tx.insert(auditLogs).values({
      organizationId: actor.organizationId, actorId: actor.id, action: 'user.role_updated',
      entityType: 'user', entityId: userId,
      payload: { previousRoles: member.roles, roles, isVika, removedApartmentIds: removedAssignments.map(row => row.apartmentId) }
    })
    return { roles, isVika }
  })
}
