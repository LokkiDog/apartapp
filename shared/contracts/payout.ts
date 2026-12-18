import { z } from 'zod'
import Decimal from 'decimal.js'

export const payoutQuery = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  userId: z.uuid().optional()
}).strict().refine(({ from, to }) => from <= to)

export const payoutInput = z.object({
  occurredOn: z.iso.date(),
  description: z.string().trim().min(1).max(200),
  amountEur: z.number().finite().refine(value =>
    value !== 0 && Math.abs(value) <= 9_999_999_999.99 && new Decimal(value).decimalPlaces() <= 2)
}).strict()

export const payoutCreate = payoutInput.extend({ userId: z.uuid() })
export type PayoutInput = z.infer<typeof payoutInput>
export type PayoutLine = PayoutInput & { id: string; source: 'manual' | 'task' | 'cleaning' }
export type PayoutTotals = { opening: number; accrued: number; paid: number; balance: number }
export type PayoutRow = PayoutTotals & { userId: string; name: string; allTime: number; lines: PayoutLine[] }

export function sumPayouts(rows: PayoutTotals[]): PayoutTotals {
  const sum = (key: keyof PayoutTotals) => rows.reduce((total, row) => total.plus(row[key]), new Decimal(0)).toNumber()
  return { opening: sum('opening'), accrued: sum('accrued'), paid: sum('paid'), balance: sum('balance') }
}

export function payoutImpact(line: PayoutInput, from: string, to: string): PayoutTotals {
  const amount = line.occurredOn <= to ? line.amountEur : 0
  const opening = line.occurredOn < from ? amount : 0
  return { opening, accrued: Math.max(0, amount - opening), paid: Math.max(0, opening - amount), balance: amount }
}

export function previewPayout(row: PayoutTotals, from: string, to: string, draft: PayoutInput, original?: PayoutInput) {
  const rows = [row, payoutImpact(draft, from, to)]
  if (original) {
    // Reversing a payment must reduce the paid column, not increase earnings.
    const previous = payoutImpact(original, from, to)
    rows.push({ opening: -previous.opening, accrued: -previous.accrued, paid: -previous.paid, balance: -previous.balance })
  }
  return sumPayouts(rows)
}
