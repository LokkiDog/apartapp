import { taskExpensesSchema } from './expense'
import { guestEmailSchema } from './guests'
import { z } from 'zod'
import Decimal from 'decimal.js'
import { specialServiceIconNames } from '../config/special-service-icons'

export const moneyEurSchema = z.number().finite().nonnegative().max(9_999_999_999.99).transform(value => Number(new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)))

export const userRoleSchema = z.enum(['administrator', 'manager', 'cleaner', 'specialist'])
export function isApartmentOwnerEligible(roles: readonly string[]) {
  return roles.includes('manager') || roles.includes('administrator')
}
export const appLocaleSchema = z.enum(['ru', 'en', 'he'])
export type AppLocale = z.infer<typeof appLocaleSchema>
export const hotelStatusSchema = z.enum(['active', 'archived'])
export const apartmentStatusSchema = z.enum(['active', 'inactive', 'archived'])
export const cleaningStatusSchema = z.enum(['unassigned', 'assigned', 'in_progress', 'completed', 'canceled'])
export const taskStatusSchema = z.enum(['open', 'in_progress', 'resolved', 'completed', 'canceled'])
export const taskCategorySchema = z.enum(['general', 'cash'])
export const taskPrioritySchema = z.enum(['low', 'normal', 'high', 'urgent'])
export const inventoryMovementSchema = z.enum(['replenishment', 'usage', 'adjustment_in', 'adjustment_out'])

export const hotelInputSchema = z.object({
  name: z.string().trim().min(1).max(160),
  address: z.string().trim().min(1).max(500),
  addressAttribution: z.string().trim().min(1).max(200).nullable().optional(),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180)
})

export const hotelReverseGeocodeQuerySchema = z.object({
  latitude: z.coerce.number().finite().min(-90).max(90),
  longitude: z.coerce.number().finite().min(-180).max(180)
}).strict()

const tariffFields = {
  cleanerPoolEur: moneyEurSchema,
  laundryEur: moneyEurSchema,
  serviceEur: moneyEurSchema
}

function withCalculatedTariff<Shape extends z.ZodRawShape>(shape: Shape) {
  return z.object({ ...shape, ...tariffFields }).transform(value => {
    const tariff = value as typeof value & { cleanerPoolEur: number, laundryEur: number, serviceEur: number }
    return {
      ...value,
      ownerTotalEur: Number(new Decimal(tariff.cleanerPoolEur).plus(tariff.laundryEur).plus(tariff.serviceEur).toDecimalPlaces(2, Decimal.ROUND_HALF_UP))
    }
  })
}

const checklistLabelSchema = z.string().trim().min(1).max(200)
export const maxChecklistTemplateItems = 100
const checklistGroupNameSchema = z.string().trim().min(1).max(100)
const checklistGroupSchema = z.object({ name: checklistGroupNameSchema, items: z.array(checklistLabelSchema).min(1).max(maxChecklistTemplateItems) })
export type ChecklistGroup = z.infer<typeof checklistGroupSchema>
export type ChecklistTemplateEntry = string | ChecklistGroup
export type ChecklistItem = { label: string, checked: boolean, group?: string, groupStart?: true }

function isChecklistGroup(entry: ChecklistTemplateEntry): entry is ChecklistGroup {
  return typeof entry !== 'string'
}

export function checklistTemplateItemCount(entries: readonly ChecklistTemplateEntry[]) {
  return entries.reduce((count, entry) => count + (isChecklistGroup(entry) ? entry.items.length : 1), 0)
}

export const checklistTemplateSchema = z.array(z.union([checklistLabelSchema, checklistGroupSchema])).max(maxChecklistTemplateItems)
  .refine(entries => checklistTemplateItemCount(entries) <= maxChecklistTemplateItems, 'В шаблоне может быть не более 100 пунктов')
  .superRefine((entries, context) => {
    const groupNames = new Set<string>()
    entries.forEach((entry, index) => {
      if (!isChecklistGroup(entry)) return
      if (groupNames.has(entry.name)) {
        context.addIssue({ code: 'custom', path: [index, 'name'], message: 'Названия групп не должны повторяться' })
      }
      groupNames.add(entry.name)
    })
  })

export const checklistTemplateInputSchema = z.object({
  name: z.string().trim().min(1).max(160),
  entries: checklistTemplateSchema.refine(entries => entries.length > 0, 'Добавьте хотя бы один пункт')
})

export type ChecklistTemplate = z.infer<typeof checklistTemplateInputSchema> & { id: string }

export const checklistConfigurationSchema = z.object({
  entries: checklistTemplateSchema,
  templateIds: z.array(z.uuid()).max(maxChecklistTemplateItems)
    .refine(ids => new Set(ids).size === ids.length, 'Чек-лист уже прикреплён')
})

export type ChecklistConfiguration = z.infer<typeof checklistConfigurationSchema>

export function buildCleaningChecklist(
  defaultChecklist: readonly ChecklistTemplateEntry[] = [],
  additionalChecklist: readonly ChecklistTemplateEntry[] = []
): ChecklistItem[] {
  return appendChecklistEntries([], [...defaultChecklist, ...additionalChecklist])
}

export function appendChecklistEntries(checklist: readonly ChecklistItem[], entries: readonly ChecklistTemplateEntry[]): ChecklistItem[] {
  const result = [...checklist]
  for (const entry of entries) {
    if (isChecklistGroup(entry)) {
      const repeatsGroupName = result.at(-1)?.group === entry.name
      result.push(...entry.items.map((label, index): ChecklistItem => ({
        label, checked: false, group: entry.name, ...(repeatsGroupName && index === 0 ? { groupStart: true } : {})
      })))
    } else {
      result.push({ label: entry, checked: false })
    }
  }
  return result
}

export function checklistHasSameItems(checklist: readonly ChecklistItem[], template: readonly ChecklistItem[]) {
  return checklist.length === template.length
    && checklist.every((item, index) => item.label === template[index]?.label && item.group === template[index]?.group && item.groupStart === template[index]?.groupStart)
}
const apartmentTypeAutoWriteOffSchema = z.object({ consumableId: z.uuid(), quantity: z.coerce.number().finite().positive().max(9_999_999.999) })
export const apartmentTypeInputSchema = withCalculatedTariff({
  name: z.string().trim().min(1).max(100),
  defaultLinenGuestCount: z.coerce.number().int('Укажите целое число').min(1, 'Укажите хотя бы одного гостя').max(50, 'Максимум 50 гостей').default(2),
  defaultChecklist: checklistTemplateSchema.default(['Сменить белье и полотенца', 'Проверить санузел и кухню', 'Проверить расходники']),
  checklistConfiguration: checklistConfigurationSchema.optional(),
  autoWriteOffs: z.array(apartmentTypeAutoWriteOffSchema).max(500).default([]).superRefine((rules, context) => {
    if (new Set(rules.map(rule => rule.consumableId)).size !== rules.length) context.addIssue({ code: 'custom', message: 'Расходники в автосписании не должны повторяться' })
  })
})
const apartmentTariffInputSchema = withCalculatedTariff({})
const apartmentManagerIdsSchema = z.array(z.uuid({ error: 'Выберите корректных собственников' })).max(100).superRefine((managerIds, context) => {
  if (new Set(managerIds).size !== managerIds.length) context.addIssue({ code: 'custom', message: 'Собственники не должны повторяться' })
})

export const apartmentInputSchema = z.object({
  hotelId: z.uuid({ error: 'Выберите апарт-отель' }),
  managerIds: apartmentManagerIdsSchema.default([]),
  apartmentTypeId: z.uuid({ error: 'Выберите тип апартамента' }),
  name: z.string().trim().min(1, 'Введите название').max(160, 'Название не должно превышать 160 символов'),
  building: z.string().trim().max(100, 'Корпус не должен превышать 100 символов').optional().default(''),
  locationDetails: z.string().trim().max(250, 'Расположение не должно превышать 250 символов').optional().default(''),
  capacity: z.coerce.number().int('Укажите целое число').positive('Укажите хотя бы одного гостя').max(50, 'Максимум 50 гостей'),
  rooms: z.coerce.number().int('Укажите целое число').positive('Укажите хотя бы одну комнату').max(20, 'Максимум 20 комнат'),
  checkInTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Укажите время заезда'),
  checkOutTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Укажите время выезда'),
  instructions: z.string().max(5000, 'Инструкции не должны превышать 5000 символов').optional().default(''),
  automaticLinenCollection: z.boolean().optional().default(false),
  additionalChecklist: checklistTemplateSchema.default([]),
  checklistConfiguration: checklistConfigurationSchema.optional(),
  status: apartmentStatusSchema.optional().default('active'),
  tariffOverride: apartmentTariffInputSchema.optional()
})
export const apartmentUpdateSchema = apartmentInputSchema.partial().extend({
  managerIds: apartmentManagerIdsSchema.optional(),
  additionalChecklist: checklistTemplateSchema.optional(),
  automaticLinenCollection: z.boolean().optional()
})
export const apartmentOwnerSettingsSchema = z.object({
  checkInTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Укажите время заезда'),
  checkOutTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Укажите время выезда')
}).strict()

export const nameTranslationsSchema = z.object({
  ru: z.string().trim().max(240).optional(),
  en: z.string().trim().max(240).optional(),
  he: z.string().trim().max(240).optional()
}).strict()
export const serviceTranslationInputSchema = z.object({ name: z.string().trim().min(1).max(120) }).strict()

export const specialServiceInputSchema = z.object({
  nameTranslations: nameTranslationsSchema.optional(),
  name: z.string().trim().min(1).max(120),
  priceEur: moneyEurSchema,
  managerSharePercent: z.coerce.number().int().min(0).max(100),
  active: z.boolean().default(true),
  iconName: z.enum(specialServiceIconNames).optional()
})

const stayFieldsSchema = z.object({
  apartmentId: z.uuid(),
  checkInOn: z.iso.date(),
  checkOutOn: z.iso.date(),
  adultCount: z.coerce.number().int().min(1).max(50),
  childCount: z.coerce.number().int().min(0).max(50),
  specialRequests: z.string().max(2000).optional().default(''),
  guestName: z.string().trim().max(160).optional().default(''),
  guestPhone: z.string().trim().max(50).optional().default(''),
  guestEmail: guestEmailSchema.optional(),
  guestComment: z.string().max(2000).optional().default(''),
  serviceIds: z.array(z.uuid()).default([]),
  cashAmountEur: moneyEurSchema.nullable().optional()
})

function validateStayDates(value: { checkInOn: string; checkOutOn: string }, context: z.RefinementCtx) {
  if (value.checkOutOn <= value.checkInOn) {
    context.addIssue({ code: 'custom', path: ['checkOutOn'], message: 'Выезд должен быть позже заезда' })
  }
}

export const stayInputSchema = stayFieldsSchema.superRefine(validateStayDates)
export const importedStayInputSchema = stayFieldsSchema.extend({
  adultCount: stayFieldsSchema.shape.adultCount.nullable(),
  childCount: stayFieldsSchema.shape.childCount.nullable()
}).superRefine((value, context) => {
  validateStayDates(value, context)
  if ((value.adultCount === null) !== (value.childCount === null)) {
    const field = value.adultCount === null ? 'adultCount' : 'childCount'
    context.addIssue({ code: 'custom', path: [field], message: 'Укажите число взрослых и детей' })
  }
})
export const stayCreateInputSchema = stayFieldsSchema.extend({ guestId: z.uuid().optional() }).superRefine(validateStayDates)
const expectedStayApartment = { expectedApartmentId: z.uuid().optional() }
export const stayUpdateInputSchema = stayInputSchema.safeExtend(expectedStayApartment)
export const importedStayUpdateInputSchema = importedStayInputSchema.safeExtend(expectedStayApartment)

const stayDatesSchema = stayFieldsSchema.pick({ checkInOn: true, checkOutOn: true }).superRefine(validateStayDates)
export const icalDateDecisionSchema = z.object({
  decision: z.enum(['keep_local_dates', 'accept_booking_dates']),
  local: stayDatesSchema,
  remote: stayDatesSchema
})

const optionalApartmentIdsSchema = z.preprocess(value => {
  if (value === undefined || value === null || value === '') return undefined
  const values = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []
  return [...new Set(values.map(item => String(item).trim()).filter(Boolean))]
}, z.array(z.uuid({ error: 'Некорректный апартамент' })).min(1, 'Выберите хотя бы один апартамент').optional())

export const stayListQuerySchema = z.object({
  hotelId: z.uuid({ error: 'Некорректный отель' }).optional(),
  apartmentIds: optionalApartmentIdsSchema,
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  includeUncleaned: z.union([z.literal('true'), z.literal('false'), z.boolean()]).transform(value => value === true || value === 'true').optional(),
  onlyMine: z.union([z.literal('true'), z.literal('false'), z.boolean()]).transform(value => value === true || value === 'true').optional(),
  onlyVika: z.union([z.literal('true'), z.literal('false'), z.boolean()]).transform(value => value === true || value === 'true').optional()
}).strict().superRefine((value, context) => {
  if (value.hotelId && value.apartmentIds) {
    context.addIssue({ code: 'custom', path: ['apartmentIds'], message: 'Выберите отель или апартаменты' })
  }
})

export type StayListQuery = z.infer<typeof stayListQuerySchema>

export const workListQuerySchema = z.object({
  view: z.enum(['all', 'operational', 'history']).default('all'),
  cursor: z.string().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50)
}).strict()

export type WorkListQuery = z.infer<typeof workListQuerySchema>
export type PaginatedWorkList<T> = { items: T[]; nextCursor: string | null }

export const notificationListQuerySchema = z.object({
  paginated: z.union([z.literal('true'), z.literal('false'), z.boolean()]).transform(value => value === true || value === 'true').default(false),
  cursor: z.string().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30)
}).strict()

export const cleaningAssignmentInputSchema = z.object({ cleanerIds: z.array(z.uuid()).min(1), scheduledOn: z.iso.date(), assignmentComment: z.string().trim().max(2000).optional() })
export const cleaningTariffOverrideSchema = withCalculatedTariff({ reason: z.string().trim().min(3).max(1000) })
const checklistProgressItemSchema = z.object({ label: z.string().min(1), checked: z.boolean(), group: checklistGroupNameSchema.optional(), groupStart: z.literal(true).optional() })
export const maxWorkChecklistItems = 200
export const configuredWorkChecklistSchema = z.array(checklistProgressItemSchema.extend({ label: checklistLabelSchema })).max(maxWorkChecklistItems)
export const cleaningInputSchema = withCalculatedTariff({
  apartmentId: z.uuid(),
  stayId: z.uuid().nullable().optional(),
  cleanerIds: z.array(z.uuid()).default([]),
  cashAssigneeId: z.uuid().nullable().optional(),
  scheduledOn: z.iso.date(),
  assignmentComment: z.string().trim().max(2000).optional(),
  isUrgent: z.boolean().optional(),
  urgencyOverride: z.boolean().nullable().optional(),
  checklist: configuredWorkChecklistSchema.optional(),
  checklistCustomized: z.boolean().optional()
})
export const cleaningUpdateSchema = withCalculatedTariff({
  cleanerIds: z.array(z.uuid()).default([]),
  cashAssigneeId: z.uuid().nullable().optional(),
  scheduledOn: z.iso.date(),
  assignmentComment: z.string().trim().max(2000).optional(),
  isUrgent: z.boolean().optional(),
  urgencyOverride: z.boolean().nullable().optional(),
  apartmentId: z.uuid().optional(),
  stayId: z.uuid().nullable().optional(),
  checklist: configuredWorkChecklistSchema.optional(),
  checklistCustomized: z.boolean().optional(),
  reason: z.string().trim().max(1000).default('')
})

export const cleaningLinenUpdateSchema = z.object({
  collected: z.boolean()
}).strict()

export const cleaningRouteUpdateSchema = z.object({
  cleanerId: z.uuid(),
  scheduledOn: z.iso.date(),
  cleaningIds: z.array(z.uuid()).min(1).max(500)
}).superRefine((value, context) => {
  if (new Set(value.cleaningIds).size !== value.cleaningIds.length) {
    context.addIssue({ code: 'custom', path: ['cleaningIds'], message: 'Уборки в маршруте не должны повторяться' })
  }
})

export const cleaningProblemInputSchema = z.object({
  id: z.uuid(),
  description: z.string().trim().min(1, 'Укажите проблему').max(2000),
  details: z.string().trim().max(2000).optional()
})
const cleaningProblemsInputSchema = z.array(cleaningProblemInputSchema).max(50).refine(
  problems => new Set(problems.map(problem => problem.id)).size === problems.length,
  { message: 'Проблемы не должны повторяться' }
)

export const completionInputSchema = z.object({
  checklist: z.array(checklistProgressItemSchema),
  comment: z.string().max(2000).default(''),
  hasProblem: z.boolean().default(false),
  problemDescription: z.string().max(2000).default(''),
  problemDetails: z.string().trim().max(2000).optional(),
  problems: cleaningProblemsInputSchema.default([]),
  inventoryReports: z.array(z.object({
    consumableId: z.uuid(),
    usedQuantity: z.coerce.number().finite().nonnegative().max(9_999_999.999),
    remainingQuantity: z.coerce.number().finite().nonnegative().max(9_999_999.999)
  })).max(500).optional()
}).superRefine((value, context) => {
  if (value.hasProblem && !value.problemDescription.trim()) {
    context.addIssue({ code: 'custom', path: ['problemDescription'], message: 'Опишите проблему' })
  }
})

export const workProgressInputSchema = z.object({
  checklist: z.array(checklistProgressItemSchema),
  comment: z.string().max(2000).default(''),
  hasProblem: z.boolean().default(false),
  problemDescription: z.string().max(2000).default(''),
  problemDetails: z.string().trim().max(2000).optional(),
  problems: cleaningProblemsInputSchema.default([]),
  inventoryReports: z.array(z.object({
    consumableId: z.uuid(),
    usedQuantity: z.coerce.number().finite().nonnegative().max(9_999_999.999),
    remainingQuantity: z.coerce.number().finite().nonnegative().max(9_999_999.999)
  })).max(500).optional()
}).superRefine((value, context) => {
  if (value.hasProblem && !value.problemDescription.trim()) {
    context.addIssue({ code: 'custom', path: ['problemDescription'], message: 'Опишите проблему' })
  }
})

const taskCostsSchema = z.object({
  ownerCostEur: moneyEurSchema.optional(),
  expenses: taskExpensesSchema.optional()
})
export const taskCompletionInputSchema = completionInputSchema.and(taskCostsSchema)
export const taskWorkProgressInputSchema = workProgressInputSchema.and(taskCostsSchema)

export const cleaningInventoryReportInputSchema = z.object({
  reports: z.array(z.object({
    consumableId: z.uuid(),
    usedQuantity: z.coerce.number().finite().nonnegative().max(9_999_999.999),
    remainingQuantity: z.coerce.number().finite().nonnegative().max(9_999_999.999)
  })).max(500)
})

export const taskInputSchema = z.object({
  apartmentId: z.uuid(),
  assigneeId: z.uuid().nullable().optional(),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000).default(''),
  priority: taskPrioritySchema.default('normal'),
  dueOn: z.iso.date().nullable().optional(),
  ownerCostEur: moneyEurSchema.default(0),
  assigneePayoutEur: moneyEurSchema.default(0),
  checklist: z.array(checklistProgressItemSchema).default([])
})

export const cashTaskInputSchema = taskInputSchema.extend({
  category: z.literal('cash'),
  assigneeId: z.uuid(),
  expectedAmountEur: moneyEurSchema,
  reportIncluded: z.boolean().default(true)
})

export const taskCreateInputSchema = z.union([
  taskInputSchema.extend({ category: z.literal('general').optional() }),
  cashTaskInputSchema
])

export const cashTaskCollectSchema = z.object({ amountEur: moneyEurSchema })
export const cashTaskReceiveSchema = z.object({ amountEur: moneyEurSchema })
export const cashTaskCorrectionSchema = z.object({ amountEur: moneyEurSchema.optional(), reportIncluded: z.boolean().optional() }).refine(value => value.amountEur !== undefined || value.reportIncluded !== undefined, 'Укажите изменения')

export const taskUpdateSchema = taskInputSchema.partial().extend({
  ownerCostEur: moneyEurSchema.optional(),
  assigneePayoutEur: moneyEurSchema.optional(),
  checklist: z.array(checklistProgressItemSchema).optional(),
  expectedChecklist: z.array(checklistProgressItemSchema).optional(),
  status: taskStatusSchema.optional()
})

export const consumableInputSchema = z.object({
  name: z.string().trim().min(1).max(160),
  category: z.string().trim().min(1).max(100),
  unit: z.string().trim().min(1).max(32)
})

export const inventoryReplenishmentInputSchema = z.object({
  consumableId: z.uuid(),
  quantity: z.coerce.number().positive(),
  unitCostEur: moneyEurSchema,
  note: z.string().max(500).default(''),
  minimumQuantity: z.coerce.number().int('Порог должен быть целым числом').nonnegative('Порог не может быть отрицательным').default(0),
  targetQuantity: z.coerce.number().int('Целевой остаток должен быть целым числом').nonnegative('Целевой остаток не может быть отрицательным').default(0)
}).superRefine((value, context) => {
  if (value.minimumQuantity > 0 && value.targetQuantity <= value.minimumQuantity) {
    context.addIssue({ code: 'custom', path: ['targetQuantity'], message: 'Целевой остаток должен быть больше порога пополнения' })
  }
})

export const inventoryStockUpdateInputSchema = z.object({
  quantity: z.coerce.number().finite().nonnegative(),
  unitCostEur: moneyEurSchema,
  note: z.string().max(500).default(''),
  minimumQuantity: z.coerce.number().int('Порог должен быть целым числом').nonnegative('Порог не может быть отрицательным').default(0),
  targetQuantity: z.coerce.number().int('Целевой остаток должен быть целым числом').nonnegative('Целевой остаток не может быть отрицательным').default(0)
}).superRefine((value, context) => {
  if (value.minimumQuantity > 0 && value.targetQuantity <= value.minimumQuantity) {
    context.addIssue({ code: 'custom', path: ['targetQuantity'], message: 'Целевой остаток должен быть больше порога пополнения' })
  }
})

export const inventoryUsageInputSchema = z.object({
  consumableId: z.uuid(),
  quantity: z.coerce.number().positive(),
  sourceType: z.enum(['cleaning', 'task']),
  sourceId: z.uuid(),
  note: z.string().max(500).default('')
})

export type UserRole = z.infer<typeof userRoleSchema>
export type HotelInput = z.infer<typeof hotelInputSchema>
export type ApartmentInput = z.infer<typeof apartmentInputSchema>
export type StayInput = z.infer<typeof stayInputSchema>
