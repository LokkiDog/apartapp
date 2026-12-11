import { and, asc, eq, inArray, or, sql } from 'drizzle-orm'
import { buildCleaningChecklist, checklistTemplateInputSchema } from '@contracts/crm'
import { requireRole, type Actor } from '../../infrastructure/auth/actor'
import { db } from '../../infrastructure/database/client'
import { apartments, apartmentTypes, checklistTemplates } from '../../infrastructure/database/schema'
import { lockChecklistConfiguration, resolveChecklistConfiguration, syncFutureTemplateCleanings } from './checklist-configuration'

function templateScope(organizationId: string, id: string) {
  return and(eq(checklistTemplates.organizationId, organizationId), eq(checklistTemplates.id, id))
}

function usesTemplate(column: typeof apartments.checklistConfiguration | typeof apartmentTypes.checklistConfiguration, id: string) {
  return sql`${column}->'templateIds' @> ${JSON.stringify([id])}::jsonb`
}

export async function listChecklistTemplates(actor: Actor) {
  requireRole(actor, 'administrator')
  return db.select({ id: checklistTemplates.id, name: checklistTemplates.name, entries: checklistTemplates.entries })
    .from(checklistTemplates).where(eq(checklistTemplates.organizationId, actor.organizationId))
    .orderBy(asc(checklistTemplates.name), asc(checklistTemplates.id))
}

export async function createChecklistTemplate(actor: Actor, input: unknown) {
  requireRole(actor, 'administrator')
  const data = checklistTemplateInputSchema.parse(input)
  const [template] = await db.insert(checklistTemplates).values({ ...data, organizationId: actor.organizationId }).returning()
  return template
}

export async function updateChecklistTemplate(actor: Actor, id: string, input: unknown) {
  requireRole(actor, 'administrator')
  const data = checklistTemplateInputSchema.parse(input)
  const { organizationId } = actor
  return db.transaction(async tx => {
    await lockChecklistConfiguration(tx, organizationId)
    const current = await tx.query.checklistTemplates.findFirst({ where: templateScope(organizationId, id) })
    if (!current) throw createError({ statusCode: 404, statusMessage: 'Чек-лист не найден' })
    const [template] = await tx.update(checklistTemplates).set({ ...data, updatedAt: new Date() })
      .where(templateScope(organizationId, id)).returning()
    if (JSON.stringify(current.entries) === JSON.stringify(data.entries)) return template

    const types = await tx.query.apartmentTypes.findMany({
      where: and(eq(apartmentTypes.organizationId, organizationId), usesTemplate(apartmentTypes.checklistConfiguration, id))
    })
    const nextTypeEntries = new Map<string, typeof data.entries>()
    for (const type of types) {
      if (!type.checklistConfiguration) continue
      const entries = await resolveChecklistConfiguration(tx, organizationId, type.checklistConfiguration)
      nextTypeEntries.set(type.id, entries)
      await tx.update(apartmentTypes).set({ defaultChecklist: entries, updatedAt: new Date() })
        .where(and(eq(apartmentTypes.organizationId, organizationId), eq(apartmentTypes.id, type.id)))
    }
    const linkedTypeIds = [...nextTypeEntries.keys()]
    const affected = await tx.query.apartments.findMany({
      where: and(eq(apartments.organizationId, organizationId), or(
        usesTemplate(apartments.checklistConfiguration, id),
        linkedTypeIds.length ? inArray(apartments.apartmentTypeId, linkedTypeIds) : undefined
      )),
      with: { type: true }
    })
    const previousTypeEntries = new Map(types.map(type => [type.id, type.defaultChecklist]))
    for (const apartment of affected) {
      const before = buildCleaningChecklist(previousTypeEntries.get(apartment.apartmentTypeId) ?? apartment.type.defaultChecklist, apartment.additionalChecklist)
      let additional = apartment.additionalChecklist
      if (apartment.checklistConfiguration?.templateIds.includes(id)) {
        additional = await resolveChecklistConfiguration(tx, organizationId, apartment.checklistConfiguration)
        await tx.update(apartments).set({ additionalChecklist: additional, updatedAt: new Date() })
          .where(and(eq(apartments.organizationId, organizationId), eq(apartments.id, apartment.id)))
      }
      const after = buildCleaningChecklist(apartment.type.defaultChecklist, additional)
      await syncFutureTemplateCleanings(tx, organizationId, apartment.id, before, after)
    }
    return template
  })
}

export async function deleteChecklistTemplate(actor: Actor, id: string) {
  requireRole(actor, 'administrator')
  const { organizationId } = actor
  return db.transaction(async tx => {
    await lockChecklistConfiguration(tx, organizationId)
    const scope = templateScope(organizationId, id)
    const template = await tx.query.checklistTemplates.findFirst({ where: scope, columns: { id: true } })
    if (!template) throw createError({ statusCode: 404, statusMessage: 'Чек-лист не найден' })
    const linkedType = await tx.query.apartmentTypes.findFirst({
      where: and(eq(apartmentTypes.organizationId, organizationId), usesTemplate(apartmentTypes.checklistConfiguration, id)),
      columns: { id: true }
    })
    const linkedApartment = await tx.query.apartments.findFirst({
      where: and(eq(apartments.organizationId, organizationId), usesTemplate(apartments.checklistConfiguration, id)),
      columns: { id: true }
    })
    if (linkedType || linkedApartment) throw createError({ statusCode: 409, statusMessage: 'Сначала открепите чек-лист от типов и апартаментов' })
    await tx.delete(checklistTemplates).where(scope)
    return { ok: true }
  })
}
