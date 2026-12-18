import { taskCompletionInputSchema, taskWorkProgressInputSchema } from '../shared/contracts/crm'
import { describe, expect, it } from 'vitest'
import { expenseInputSchema, expenseListQuerySchema } from '../shared/contracts/expense'

const apartmentId = '00000000-0000-4000-8000-000000000001'

describe('expense contracts', () => {
  it('validates and rounds a manual expense', () => {
    const expense = expenseInputSchema.parse({ apartmentId, occurredOn: '2026-08-12', amountEur: 18.555, description: ' Замена смесителя ' })
    expect(expense).toEqual({ apartmentId, occurredOn: '2026-08-12', amountEur: 18.56, description: 'Замена смесителя' })
  })

  it('accepts only statement categories for manual expenses', () => {
    const data = { apartmentId, occurredOn: '2026-08-12', amountEur: 10, description: 'Repair' }
    for (const category of ['cleaning', 'inventory', 'task', 'other']) {
      expect(expenseInputSchema.parse({ ...data, category }).category).toBe(category)
    }
    expect(expenseInputSchema.safeParse({ ...data, category: 'unknown' }).success).toBe(false)
  })

  it('rejects invalid expense fields', () => {
    expect(expenseInputSchema.safeParse({ apartmentId: 'wrong', occurredOn: '2026-08-12', amountEur: 10, description: 'Расход' }).success).toBe(false)
    expect(expenseInputSchema.safeParse({ apartmentId, occurredOn: '2026-08-12', amountEur: 0, description: 'Расход' }).success).toBe(false)
    expect(expenseInputSchema.safeParse({ apartmentId, occurredOn: '2026-08-12', amountEur: 10, description: '' }).success).toBe(false)
    expect(expenseInputSchema.safeParse({ apartmentId, occurredOn: '2026-08-12', amountEur: 10, description: 'x'.repeat(201) }).success).toBe(false)
  })

  it('limits the expense list period to 366 days', () => {
    expect(expenseListQuerySchema.safeParse({ from: '2026-01-01', to: '2027-01-01' }).success).toBe(true)
    expect(expenseListQuerySchema.safeParse({ from: '2026-01-02', to: '2027-01-03' }).success).toBe(false)
    expect(expenseListQuerySchema.safeParse({ from: '2026-08-31', to: '2026-08-01' }).success).toBe(false)
  })
})

it('keeps task expenses scoped to the task and rejects invalid totals', () => {
  const line = { occurredOn: '2026-12-01', amountEur: 4.555, description: ' Repair ' }
  const input = { checklist: [], expenses: [{ ...line, apartmentId }] }
  for (const schema of [taskCompletionInputSchema, taskWorkProgressInputSchema]) {
    expect(schema.parse(input).expenses).toEqual([{ ...line, category: 'task', amountEur: 4.56, description: 'Repair' }])
    expect(schema.parse({ checklist: [], expenses: [] }).expenses).toEqual([])
    expect(schema.safeParse({ checklist: [], expenses: [{ ...line, amountEur: 0.001 }] }).success).toBe(false)
    expect(schema.safeParse({ checklist: [], expenses: [line, { ...line, amountEur: 9999999999 }] }).success).toBe(false)
  }
})
