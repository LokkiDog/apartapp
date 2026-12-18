import { canViewAllCleanings } from '../../../shared/utils/cleaning-access'
import { and, asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { ApartmentPhotoSummary } from '@contracts/apartment-photos'
import { canAccessAssignedWork, requireWorkSectionAccess, type Actor } from '../../infrastructure/auth/actor'
import { db } from '../../infrastructure/database/client'
import { attachments, cleanings } from '../../infrastructure/database/schema'

export async function requireCleaningPhotoApartment(actor: Actor, input: unknown) {
  requireWorkSectionAccess(actor)
  const cleaningId = z.string().uuid().safeParse(input)
  if (!cleaningId.success) throw createError({ statusCode: 400, statusMessage: 'Неверный идентификатор уборки' })

  const cleaning = await db.query.cleanings.findFirst({
    where: and(eq(cleanings.id, cleaningId.data), eq(cleanings.organizationId, actor.organizationId)),
    columns: { apartmentId: true },
    with: { assignments: { columns: { cleanerId: true } } }
  })
  const canView = cleaning && (canViewAllCleanings(actor.roles)
    || cleaning.assignments.some(assignment => canAccessAssignedWork(actor, assignment.cleanerId)))
  if (!canView) throw createError({ statusCode: 404, statusMessage: 'Уборка не найдена' })
  return cleaning.apartmentId
}

export async function listCleaningApartmentPhotos(actor: Actor, cleaningId: unknown): Promise<ApartmentPhotoSummary[]> {
  const apartmentId = await requireCleaningPhotoApartment(actor, cleaningId)
  return db.query.attachments.findMany({
    where: and(
      eq(attachments.organizationId, actor.organizationId),
      eq(attachments.entityType, 'apartment'),
      eq(attachments.entityId, apartmentId)
    ),
    columns: { id: true, fileName: true },
    orderBy: [asc(attachments.position), asc(attachments.createdAt), asc(attachments.id)]
  })
}
