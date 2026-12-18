import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { managerExpenseCategorySchema } from '@contracts/report'

export function useExpenseCategories() {
  const { t } = useI18n()
  const labels = computed(() => ({
    cleaning: t('work.cleanings'),
    inventory: t('reports.procurement'),
    task: t('work.tasks'),
    other: t('reports.finance')
  }))
  const items = computed(() => managerExpenseCategorySchema.options.map(value => ({ value, label: labels.value[value] })))
  return { labels, items }
}
