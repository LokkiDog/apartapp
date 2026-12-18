import { cashTaskInputSchema, configuredWorkChecklistSchema, moneyEurSchema } from './crm'
import Decimal from 'decimal.js'
import { z } from 'zod'

const amountSchema = z.coerce.number().finite('Укажите сумму').positive('Сумма должна быть больше нуля').max(9_999_999_999.99)
  .transform(value => Number(new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)))
const taskCostSchema = z.coerce.number().finite('Укажите сумму').nonnegative('Сумма не может быть отрицательной').max(9_999_999_999.99)
  .transform(value => Number(new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)))

const categorySchema = z.enum(['general', 'cash'])
const expectedAmountSchema = moneyEurSchema.refine(value => value > 0, 'Укажите сумму больше нуля')
const categoryFields = {
  category: categorySchema.optional(),
  expectedAmountEur: expectedAmountSchema.nullish()
}
function validAmount(data: { category?: string, expectedAmountEur?: number | null }) {
  return (data.category === 'cash') === (data.expectedAmountEur != null)
}
const amountError = { path: ['expectedAmountEur'], message: 'Укажите сумму для наличных' }

const problemFields = z.object({
  ...categoryFields,
  apartmentId: z.uuid({ error: 'Выберите апартамент' }),
  description: z.string().trim().min(1, 'Укажите проблему').max(2000),
  details: z.string().trim().max(2000).optional().default('')
})
export const problemInputSchema = problemFields.extend({ category: categorySchema.default('general') }).refine(validAmount, amountError)
export const problemUpdateSchema = problemFields.omit({ apartmentId: true }).extend({
  details: z.string().trim().max(2000).optional()
}).refine(validAmount, amountError)
export const problemResolveSchema = z.object({ resolutionComment: z.string().trim().max(2000).default('') })
export const problemResolveWithTaskSchema = problemResolveSchema.extend({
  taskDisposition: z.enum(['complete', 'cancel', 'delete']).optional(),
  taskId: z.uuid().optional(),
  receivedAmountEur: moneyEurSchema.optional()
})
export const problemListQuerySchema = z.object({
  category: categorySchema.optional(),
  status: z.enum(['open', 'resolved', 'all']).default('open'),
  apartmentId: z.uuid({ error: 'Некорректный апартамент' }).optional()
}).strict()
export const problemExpenseSchema = z.object({
  occurredOn: z.iso.date(),
  amountEur: amountSchema,
  description: z.string().trim().min(1, 'Введите описание').max(200)
})
const problemTaskFields = z.object({
  assigneeId: z.uuid({ error: 'Выберите исполнителя' }),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000).default(''),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  dueOn: z.iso.date().nullable().optional(),
  ownerCostEur: taskCostSchema.optional().default(0),
  assigneePayoutEur: taskCostSchema.optional().default(0),
  checklist: configuredWorkChecklistSchema.default([])
})
export const problemTaskInputSchema = z.discriminatedUnion('category', [
  problemTaskFields.extend({ category: z.literal('general').optional() }),
  problemTaskFields.extend({
    ...cashTaskInputSchema.pick({ category: true, reportIncluded: true }).shape,
    expectedAmountEur: expectedAmountSchema,
    checklist: z.array(z.never()).max(0).default([])
  })
])
export type ProblemInput = z.infer<typeof problemInputSchema>
export type ProblemListQuery = z.infer<typeof problemListQuerySchema>
export type ProblemExpenseInput = z.infer<typeof problemExpenseSchema>
