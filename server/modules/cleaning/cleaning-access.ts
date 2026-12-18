import { eq, inArray } from 'drizzle-orm'
import { canViewAllCleanings } from '../../../shared/utils/cleaning-access'
import type { Actor } from '../../infrastructure/auth/actor'
import { db } from '../../infrastructure/database/client'
import { cleaningAssignments, cleanings } from '../../infrastructure/database/schema'

// Apply alongside the organization filter in the same statement as the cleaning read.
export function cleaningAssignmentScope(actor: Actor) {
  if (canViewAllCleanings(actor.roles)) return undefined
  return inArray(cleanings.id, db.select({ id: cleaningAssignments.cleaningId })
    .from(cleaningAssignments)
    .where(eq(cleaningAssignments.cleanerId, actor.id)))
}
