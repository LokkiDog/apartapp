import type { taskCreateInputSchema } from '@contracts/crm'
import { db } from '../../infrastructure/database/client'
import { cashTaskDetails, tasks } from '../../infrastructure/database/schema'

type NewTask = ReturnType<typeof taskCreateInputSchema.parse> & {
  organizationId: string
  createdById: string
  problemId?: string
}

export function insertTask(data: NewTask) {
  return db.transaction(async tx => {
    const { expectedAmountEur, reportIncluded, ...values } = data.category === 'cash'
      ? data
      : { ...data, expectedAmountEur: undefined, reportIncluded: undefined }
    const [task] = await tx.insert(tasks).values(values).returning()
    if (!task) throw createError({ statusCode: 500, statusMessage: 'Не удалось создать задачу' })
    if (expectedAmountEur !== undefined) {
      await tx.insert(cashTaskDetails).values({ taskId: task.id, organizationId: data.organizationId, expectedAmountEur, reportIncluded })
    }
    return task
  })
}
