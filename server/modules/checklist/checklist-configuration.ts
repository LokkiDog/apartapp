import { and, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm'
import { checklistTemplateItemCount, maxChecklistTemplateItems, type ChecklistConfiguration, type ChecklistTemplateEntry } from '@contracts/crm'
import type { db } from '../../infrastructure/database/client'
import { checklistTemplates, cleanings } from '../../infrastructure/database/schema'
import { buildCleaningChecklist, isUntouchedChecklistTemplate, sofiaToday } from '../cleaning/checklist-template'

export type ChecklistTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0]

// Serialize template edits with writes that read or replace the materialized settings.
export async function lockChecklistConfiguration(tx: ChecklistTransaction, organizationId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('checklist:' || ${organizationId}::text, 0))`)
}

export function checklistConfigurationForUpdate(
  submitted: ChecklistConfiguration | undefined,
  legacy: ChecklistTemplateEntry[] | undefined,
  current: { entries: ChecklistTemplateEntry[], configuration: ChecklistConfiguration | null }
) {
  if (submitted) return submitted
  if (legacy === undefined || JSON.stringify(legacy) === JSON.stringify(current.entries)) return current.configuration
  return { entries: legacy, templateIds: [] }
}

export async function resolveChecklistConfiguration(
  tx: ChecklistTransaction,
  organizationId: string,
  configuration: ChecklistConfiguration
) {
  const { entries, templateIds } = configuration
  const templates = templateIds.length
    ? await tx.select({ id: checklistTemplates.id, entries: checklistTemplates.entries }).from(checklistTemplates)
        .where(and(eq(checklistTemplates.organizationId, organizationId), inArray(checklistTemplates.id, templateIds)))
    : []
  if (templates.length !== templateIds.length) throw createError({ statusCode: 400, statusMessage: 'Выберите чек-листы своей организации' })
  const byId = new Map(templates.map(template => [template.id, template.entries]))
  const result = [...entries, ...templateIds.flatMap(id => byId.get(id) ?? [])]
  if (checklistTemplateItemCount(result) > maxChecklistTemplateItems) {
    throw createError({ statusCode: 400, statusMessage: 'В списке может быть не более 100 пунктов' })
  }
  return result
}

export async function syncFutureTemplateCleanings(
  tx: ChecklistTransaction,
  organizationId: string,
  apartmentId: string,
  previous: ReturnType<typeof buildCleaningChecklist>,
  next: ReturnType<typeof buildCleaningChecklist>
) {
  if (JSON.stringify(previous) === JSON.stringify(next)) return
  const eligible = and(
    eq(cleanings.organizationId, organizationId),
    eq(cleanings.apartmentId, apartmentId),
    // Older cleanings have no explicit source. Their existing items determine eligibility.
    or(isNull(cleanings.checklistCustomized), eq(cleanings.checklistCustomized, false)),
    inArray(cleanings.status, ['unassigned', 'assigned']),
    gte(cleanings.scheduledOn, sofiaToday())
  )
  const candidates = await tx.query.cleanings.findMany({ where: eligible, columns: { id: true, checklist: true } })
  for (const cleaning of candidates) {
    if (!isUntouchedChecklistTemplate(cleaning.checklist, previous)) continue
    await tx.update(cleanings).set({ checklist: next, updatedAt: new Date() })
      .where(and(eligible, eq(cleanings.id, cleaning.id), eq(cleanings.checklist, cleaning.checklist)))
  }
}
