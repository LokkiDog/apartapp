import Decimal from 'decimal.js'
import { z } from 'zod'
import { managerExpenseCategorySchema } from './report'

const expenseAmountSchema = z.coerce.number().finite('Укажите сумму').positive('Сумма должна быть больше нуля').max(9_999_999_999.99)
  .transform(value => Number(new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)))

export type ExpenseAccess = { roles: readonly string[]; expensesEnabled?: boolean }

export function canAccessExpenses(user: ExpenseAccess | null | undefined): boolean {
  return Boolean(user && (user.roles.includes('administrator') || (user.roles.includes('specialist') && user.expensesEnabled)))
}

export type ExpenseApartment = { id: string; name: string; hotel: { id: string; name: string } }

export const expenseAccessSettingsSchema = z.object({
  expensesEnabled: z.boolean(),
  expenseApartmentIds: z.array(z.uuid()).max(10000).nullable().optional()
}).strict()

export const expenseInputSchema = z.object({
  apartmentId: z.uuid({ error: 'Выберите апартамент' }),
  occurredOn: z.iso.date(),
  category: managerExpenseCategorySchema.optional(),
  amountEur: expenseAmountSchema,
  description: z.string().trim().min(1, 'Введите описание').max(200, 'Описание не должно превышать 200 символов')
})

export const taskExpenseSchema = expenseInputSchema.omit({ apartmentId: true }).extend({
  category: z.literal('task').catch('task'),
  amountEur: expenseAmountSchema.pipe(z.number().positive())
})
export type TaskExpense = z.infer<typeof taskExpenseSchema>

export function taskExpenseTotal(items: TaskExpense[]) {
  return items.reduce((sum, item) => sum.plus(item.amountEur), new Decimal(0)).toNumber()
}

export const taskExpensesSchema = z.array(taskExpenseSchema).max(100)
  .refine(items => taskExpenseTotal(items) <= 9_999_999_999.99, 'Превышена максимальная сумма расходов')

export const expenseListQuerySchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  apartmentId: z.uuid({ error: 'Некорректный апартамент' }).optional()
}).strict().superRefine((value, context) => {
  if (value.to < value.from) context.addIssue({ code: 'custom', path: ['to'], message: 'Дата окончания должна быть не раньше даты начала' })
  const days = Math.floor((Date.parse(`${value.to}T00:00:00Z`) - Date.parse(`${value.from}T00:00:00Z`)) / 86_400_000) + 1
  if (days > 366) context.addIssue({ code: 'custom', path: ['to'], message: 'Максимальный период — 366 дней' })
})

export type ExpenseInput = z.infer<typeof expenseInputSchema>
export type ExpenseListQuery = z.infer<typeof expenseListQuerySchema>
