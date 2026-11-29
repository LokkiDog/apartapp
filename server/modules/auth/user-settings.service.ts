import { and, eq, max, ne } from 'drizzle-orm'
import { createError } from 'h3'
import type { UserSettings } from '@contracts/user-settings'
import { requireRole, type Actor } from '../../infrastructure/auth/actor'
import { db } from '../../infrastructure/database/client'
import { auditLogs, authTokens, users } from '../../infrastructure/database/schema'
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
  return { ...member, invitationResendAvailableAt: availableAt }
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
