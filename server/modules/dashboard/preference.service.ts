import { and, eq } from 'drizzle-orm'
import type { DashboardPreference } from '@contracts/dashboard-bookings'
import { requireRole, type Actor } from '../../infrastructure/auth/actor'
import { db } from '../../infrastructure/database/client'
import { dashboardPreferences as preferences } from '../../infrastructure/database/schema'

export async function dashboardPreference(actor: Actor): Promise<DashboardPreference> {
  requireRole(actor, 'administrator')
  const preference = await db.query.dashboardPreferences.findFirst({
    where: and(eq(preferences.organizationId, actor.organizationId), eq(preferences.userId, actor.id)),
    columns: { view: true }
  })
  return preference ?? { view: 'cleanings' }
}

export async function saveDashboardPreference(actor: Actor, { view }: DashboardPreference) {
  requireRole(actor, 'administrator')
  await db.insert(preferences).values({ organizationId: actor.organizationId, userId: actor.id, view })
    .onConflictDoUpdate({ target: [preferences.organizationId, preferences.userId], set: { view } })
  return { view }
}
