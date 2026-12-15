import type { ClientModule } from '@contracts/platform'

export const clientModuleGroups: ReadonlyArray<{
  label: string
  modules: ReadonlyArray<{ field: ClientModule; label: string; description?: string }>
}> = [
  {
    label: 'Клиенты и общение',
    modules: [
      { field: 'messagingEnabled', label: 'Сообщения' },
      { field: 'guestsEnabled', label: 'Гости' },
      { field: 'aiAgentsEnabled', label: 'ИИ-агенты' }
    ]
  },
  {
    label: 'Работа',
    modules: [
      { field: 'automaticLinenCollectionEnabled', label: 'Автосбор белья' },
      { field: 'vikaEnabled', label: 'Вика', description: 'Отметка пользователя и фильтр «Только Викины».' }
    ]
  }
]

export const clientModuleFields = clientModuleGroups.flatMap(group => group.modules.map(module => module.field))
