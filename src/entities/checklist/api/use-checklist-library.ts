import type { ChecklistTemplate } from '@contracts/crm'
import { useCurrentUser, useCurrentUserScope } from '#fsd/shared/auth'

export function useChecklistLibrary() {
  const currentUser = useCurrentUser()
  const scope = useCurrentUserScope()
  return useAsyncData('checklist-library', () => currentUser.value?.roles.includes('administrator')
    ? $fetch<ChecklistTemplate[]>('/api/checklist-templates')
    : Promise.resolve([]), { server: false, default: () => [], watch: [scope] })
}
