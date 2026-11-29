import { z } from 'zod'
import type { UserRole } from './crm'
import { profileUpdateSchema } from './platform'

export const userNameUpdateSchema = profileUpdateSchema.pick({ name: true })
export const userSettingsIdSchema = z.uuid()

export interface UserSettings {
  id: string
  name: string
  email: string
  roles: UserRole[]
  status: 'active' | 'invited' | 'blocked' | 'archived'
  isSuperuser: boolean
  isVika: boolean
  expensesEnabled: boolean
  expenseApartmentIds: string[] | null
  invitationResendAvailableAt: string | null
}
