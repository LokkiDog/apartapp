import { describe, expect, it } from 'vitest'
import { apartmentTypeInputSchema, completionInputSchema, workProgressInputSchema } from '../shared/contracts/crm'
import { buildCleaningChecklist, groupedChecklistChanged, isUntouchedChecklistTemplate, sofiaToday } from '../server/modules/cleaning/checklist-template'

describe('cleaning checklist template', () => {
  const template = buildCleaningChecklist(['Из типа'], ['Из апартамента'])

  it('recognizes only an unchanged and unchecked template as safe to synchronize', () => {
    expect(isUntouchedChecklistTemplate(template, template)).toBe(true)
    expect(isUntouchedChecklistTemplate([{ label: 'Из типа', checked: true }, { label: 'Из апартамента', checked: false }], template)).toBe(false)
    expect(isUntouchedChecklistTemplate([{ label: 'Свой пункт', checked: false }], template)).toBe(false)
  })

  it('copies grouped and ungrouped items in order and preserves groups through progress and completion', () => {
    const { defaultChecklist } = apartmentTypeInputSchema.parse({
      name: 'Studio', cleanerPoolEur: 5, laundryEur: 3, serviceEur: 2,
      defaultChecklist: ['Проверить вход', { name: ' Кухня ', items: ['Протереть раковину', 'Вымыть пол'] }, { name: 'Ванная', items: ['Вымыть пол'] }]
    })
    const checklist = buildCleaningChecklist(defaultChecklist, ['Закрыть окно'])
    expect(checklist).toEqual([
      { label: 'Проверить вход', checked: false },
      { label: 'Протереть раковину', checked: false, group: 'Кухня' },
      { label: 'Вымыть пол', checked: false, group: 'Кухня' },
      { label: 'Вымыть пол', checked: false, group: 'Ванная' },
      { label: 'Закрыть окно', checked: false }
    ])
    const saved = workProgressInputSchema.parse({ checklist: checklist.map((item, index) => ({ ...item, checked: index === 2 })) }).checklist
    expect(saved[2]).toEqual({ label: 'Вымыть пол', checked: true, group: 'Кухня' })
    expect(groupedChecklistChanged(saved, checklist)).toBe(false)
    expect(isUntouchedChecklistTemplate(saved, checklist)).toBe(false)

    const completed = completionInputSchema.parse({ checklist: checklist.map(item => ({ ...item, checked: true })) }).checklist
    expect(completed[3]).toEqual({ label: 'Вымыть пол', checked: true, group: 'Ванная' })
    expect(groupedChecklistChanged(completed.filter(item => item.group !== 'Ванная'), checklist)).toBe(true)
    expect(isUntouchedChecklistTemplate(checklist.map(item => item.group === 'Ванная' ? { ...item, group: 'Санузел' } : item), checklist)).toBe(false)
  })

  it.each([
    { reason: 'an empty group', entries: [{ name: 'Кухня', items: [] }] },
    { reason: 'duplicate group names', entries: [{ name: 'Кухня', items: ['Пол'] }, { name: ' Кухня ', items: ['Стол'] }] },
    { reason: 'more than 100 items across the template', entries: [{ name: 'Кухня', items: Array.from({ length: 100 }, () => 'Пол') }, 'Проверить вход'] }
  ])('rejects $reason', ({ entries }) => {
    expect(apartmentTypeInputSchema.safeParse({
      name: 'Studio', cleanerPoolEur: 5, laundryEur: 3, serviceEur: 2, defaultChecklist: entries
    }).success).toBe(false)
  })

  it('uses the Sofia calendar date for future-cleaning eligibility', () => {
    expect(sofiaToday(new Date('2026-09-06T21:30:00.000Z'))).toBe('2026-09-07')
  })
})
