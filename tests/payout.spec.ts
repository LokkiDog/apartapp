import { describe, expect, it } from 'vitest'
import { payoutImpact, payoutInput, payoutQuery, previewPayout, sumPayouts } from '../shared/contracts/payout'
import { getCrmNavigation } from '../src/shared/auth/navigation'

describe('payout report', () => {
  const from = '2026-12-01'
  const to = '2026-12-31'
  const line = { description: 'Paid', amountEur: -12.34, occurredOn: from }
  it('accepts signed cents, rejects invalid dates, excess precision and foreign fields', () => {
    expect(payoutInput.parse(line)).toEqual(line)
    for (const amountEur of [0, 1.234, -1e10, Infinity]) expect(payoutInput.safeParse({ ...line, amountEur }).success).toBe(false)
    expect(payoutInput.safeParse({ ...line, userId: crypto.randomUUID() }).success).toBe(false)
    expect(payoutQuery.safeParse({ from: to, to: from }).success).toBe(false)
    expect(payoutQuery.safeParse({ from, to: '2026-12-32' }).success).toBe(false)
  })
  it('includes both boundaries and keeps past and future operations out of period activity', () => {
    const impact = (occurredOn: string, amountEur: number) => payoutImpact({ ...line, occurredOn, amountEur }, from, to)
    expect(sumPayouts([impact('2026-11-30', 50), impact(from, -50), impact(to, 0.1), impact(to, 0.2), impact('2027-01-01', 10)]))
      .toEqual({ opening: 50, accrued: 0.3, paid: 50, balance: 0.3 })
  })
  it('only shows payouts to administrators', () => {
    for (const role of ['administrator', 'cleaner', 'manager', 'specialist'] as const) {
      const nav = getCrmNavigation({ roles: [role], expensesEnabled: true }, key => key)
      expect(nav.groups.flatMap(group => group.items).some(item => item.to === '/payouts')).toBe(role === 'administrator')
    }
  })
})

it('previews a change of sign or date without counting the original twice', () => {
  const row = { opening: 10, accrued: 0, paid: 15, balance: -5 }
  const from = '2026-12-01'
  const to = '2026-12-31'
  const payment = { description: 'Paid', amountEur: -15, occurredOn: from }
  expect(previewPayout(row, from, to, { ...payment, amountEur: 5 }, payment))
    .toEqual({ opening: 10, accrued: 5, paid: 0, balance: 15 })
  expect(previewPayout(row, from, to, { ...payment, occurredOn: '2026-11-30' }, payment))
    .toEqual({ opening: -5, accrued: 0, paid: 0, balance: -5 })
})
