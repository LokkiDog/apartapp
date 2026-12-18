import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { problemExpenseSchema, problemInputSchema, problemListQuerySchema, problemResolveSchema, problemTaskInputSchema, problemUpdateSchema } from '../shared/contracts/problem'
import { createManagerExpenseCategoryVisibility, managerExpenseReportLines, managerExpenseReportTotal } from '../src/pages/statement/model/manager-expense-report'

const apartmentId = '00000000-0000-4000-8000-000000000001'

describe('problem registry contracts', () => {
  it('validates manual problems, resolution comments and individual EUR expenses', () => {
    expect(problemInputSchema.safeParse({ apartmentId, description: '  Broken shower holder  ' }).data).toMatchObject({ description: 'Broken shower holder', details: '' })
    expect(problemInputSchema.parse({ apartmentId, description: 'Broken shower holder', details: '  Loose screw  ' }).details).toBe('Loose screw')
    expect(problemInputSchema.safeParse({ apartmentId, description: '' }).success).toBe(false)
    expect(problemUpdateSchema.parse({ description: 'Broken shower holder' }).details).toBeUndefined()
    expect(problemResolveSchema.parse({}).resolutionComment).toBe('')
    expect(problemExpenseSchema.parse({ occurredOn: '2026-09-07', amountEur: '12.345', description: 'Part' }).amountEur).toBe(12.35)
    expect(problemExpenseSchema.safeParse({ occurredOn: '2026-09-07', amountEur: 0, description: 'Part' }).success).toBe(false)
    expect(problemTaskInputSchema.parse({ assigneeId: apartmentId, title: 'Repair', assigneePayoutEur: 12.345 }).assigneePayoutEur).toBe(12.35)
    expect(problemTaskInputSchema.parse({ assigneeId: apartmentId, title: 'Repair' }).ownerCostEur).toBe(0)
    expect(problemTaskInputSchema.safeParse({ assigneeId: apartmentId, title: 'Repair', ownerCostEur: -1 }).success).toBe(false)
    expect(problemListQuerySchema.parse({}).status).toBe('open')
  })

  it('requires positive rounded cash amounts but allows tasks without a due date', () => {
    const problem = { apartmentId, description: 'Оплата' }
    expect(problemInputSchema.parse(problem).category).toBe('general')
    for (const expectedAmountEur of [null, undefined, -1, 0, 0.004]) {
      expect(problemInputSchema.safeParse({ ...problem, category: 'cash', expectedAmountEur }).success).toBe(false)
    }
    expect(problemUpdateSchema.parse({ ...problem, category: 'cash', expectedAmountEur: 12.345 }).expectedAmountEur).toBe(12.35)
    const task = { title: 'Оплата', assigneeId: apartmentId, category: 'cash', expectedAmountEur: 25 }
    expect(problemTaskInputSchema.safeParse(task).success).toBe(true)
    expect(problemTaskInputSchema.parse({ ...task, dueOn: null }).dueOn).toBeNull()
    expect(problemTaskInputSchema.parse({ ...task, dueOn: '2026-12-20' })).toMatchObject({ reportIncluded: true, expectedAmountEur: 25 })
    expect(problemTaskInputSchema.parse({ ...task, category: 'general' })).not.toHaveProperty('expectedAmountEur')
  })

  it('keeps unresolved problem report rows out of totals until an administrator includes them', () => {
    const lines = [{ id: 'problem', category: 'task' as const, description: 'Leak', occurredOn: '2026-09-07', amountEur: 19, position: 0, included: false, problemId: apartmentId }]
    const visibility = createManagerExpenseCategoryVisibility()
    expect(managerExpenseReportTotal(lines, visibility)).toBe(0)
    expect(managerExpenseReportLines(lines, visibility)).toEqual([])
    lines[0]!.included = true
    expect(managerExpenseReportTotal(lines, visibility)).toBe(19)
  })

  it('migrates existing cleaning problems into durable apartment records', () => {
    const migration = readFileSync('server/infrastructure/database/migrations/0032_problem_registry.sql', 'utf8')
    expect(migration).toContain('ADD COLUMN "apartment_id" uuid')
    expect(migration).toContain('ON DELETE set null')
    expect(migration).toContain('financial_entries_problem_id_cleaning_problems_id_fk')
    expect(migration).toContain('manager_expense_report_lines" ADD COLUMN "included"')
  })

  it('adds an empty details field without rewriting existing problem titles', () => {
    const migration = readFileSync('server/infrastructure/database/migrations/0035_problem_details.sql', 'utf8')
    expect(migration).toContain('ADD COLUMN "details" text DEFAULT \'\' NOT NULL')
    expect(migration).toContain('ADD COLUMN "problem_details" text DEFAULT \'\' NOT NULL')
    expect(migration).not.toContain('RENAME COLUMN')
  })

  it('keeps save, resolve, reopen and delete actions in the problem card footer', () => {
    const page = readFileSync('src/pages/problems/ProblemsPage.vue', 'utf8')
    const ru = JSON.parse(readFileSync('i18n/locales/ru.json', 'utf8'))
    const detailStart = page.indexOf('v-model:open="detailOpen"')
    const footerStart = page.indexOf('<template #footer>', detailStart)
    const detailFooter = page.slice(footerStart, page.indexOf('</ResponsiveFormDialog>', footerStart))
    expect(detailFooter).toContain('@click="saveDescription"')
    expect(detailFooter).toContain('@click="resolveOpen = true"')
    expect(detailFooter).toContain('@click="reopen"')
    expect(detailFooter).toContain('@click="deleteOpen = true"')
    expect(page).toContain('@click="openTask">Назначить</UButton>')
    expect(page).toContain('title="Назначить"')
    expect(page).not.toContain('Назначить решение')
    expect(ru.problems.expenses).toBe('Расходы')
    expect(ru.problems.addExpense).toBe('Добавить')
  })

  it('groups problem details, solution task and expenses into separated sections', () => {
    const page = readFileSync('src/pages/problems/ProblemsPage.vue', 'utf8')
    const styles = readFileSync('src/app/styles/main.css', 'utf8')
    expect(page.match(/<section class="problem-detail-section/g)).toHaveLength(3)
    expect(page.indexOf(':label="t(\'problems.photos\')"')).toBeLessThan(page.indexOf('Задача по проблеме'))
    expect(page.indexOf('Задача по проблеме')).toBeLessThan(page.lastIndexOf("t('problems.expenses')"))
    expect(styles).toContain('.problem-detail-section + .problem-detail-section {\n  border-top: 1px solid')
    expect(page).toContain('<section class="problem-detail-section space-y-2">')
    expect(page).toContain(':label="taskStatusLabels[selected.activeSolutionTask.status] ?? selected.activeSolutionTask.status"')
    expect(page).not.toContain(':label="selected.activeSolutionTask.status"')
  })

  it('keeps solution-task linkage out of the description and preserves it after cancellation', () => {
    const page = readFileSync('src/pages/problems/ProblemsPage.vue', 'utf8')
    const detail = readFileSync('src/pages/work-detail/ui/WorkDetailPage.vue', 'utf8')
    const problemService = readFileSync('server/modules/problem/problem.service.ts', 'utf8')
    const taskService = readFileSync('server/modules/task/task.service.ts', 'utf8')
    const guestPreparation = readFileSync('server/modules/cleaning/guest-preparation.ts', 'utf8')
    const migration = readFileSync('server/infrastructure/database/migrations/0033_problem_task_workflow.sql', 'utf8')
    const locales = ['ru', 'en', 'he'].map(locale => JSON.parse(readFileSync(`i18n/locales/${locale}.json`, 'utf8')) as { problems: Record<string, string>, taskProblem: Record<string, string> })

    expect(page).toContain("Object.assign(taskForm, { assigneeId: '', title, description: ''")
    expect(page).not.toContain("description: `${t('problems.card')}: /problems?problemId=")
    expect(problemService).toContain('apartmentId: problem.apartmentId, problemId, createdById: actor.id')
    expect(detail).toContain("props.kind === 'task' && isAdministrator && task?.problemId")
    expect(detail).toContain(':to="`/problems?problemId=${encodeURIComponent(task.problemId)}`"')
    expect(detail).toContain("t('taskProblem.open')")
    expect(detail).not.toContain('i-lucide-circle-alert')
    expect(locales.every(locale => locale.problems.linkedProblem && locale.taskProblem.open)).toBe(true)
    expect(problemService).not.toContain("status: 'canceled', problemId: null")
    expect(taskService).not.toContain('set({ problemId: null })')
    expect(guestPreparation).not.toContain("status: 'canceled', problemId: null")
    expect(migration).toContain("WHERE \"problem_id\" IS NOT NULL AND \"status\" IN ('open', 'in_progress')")
  })

  it('previews and accumulates multiple problem photos before saving', () => {
    const page = readFileSync('src/pages/problems/ProblemsPage.vue', 'utf8')
    expect(page.match(/<PhotoFileInput :files="photos" @select="choosePhotos"/g)).toHaveLength(2)
    expect(page).toContain('photos.value.push(...selectedPhotos)')
    expect(page).toContain('URL.createObjectURL(file)')
    expect(page).toContain('URL.revokeObjectURL(preview.url)')
    expect(page.match(/v-for="preview in photoPreviews"/g)).toHaveLength(2)
    expect(page).toContain("selected.value = await $fetch<Problem>(`/api/problems/${selected.value.id}`); resetPhotos(); await refresh()")
  })
})
