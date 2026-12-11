<script setup lang="ts">
import type { ChecklistTemplate } from '@contracts/crm'
import { ChecklistTemplateDialog, ChecklistTemplateList, useChecklistLibrary } from '#fsd/entities/checklist'
import { useCurrentUser } from '#fsd/shared/auth'
import { DeleteConfirmModal, EmptyState, PageHeader } from '#fsd/shared/ui'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const currentUser = useCurrentUser()
const administrator = computed(() => currentUser.value?.roles.includes('administrator'))
if (currentUser.value && !administrator.value) await navigateTo('/')
const { data: templates, status, error, refresh } = useChecklistLibrary()
const editing = ref<ChecklistTemplate | null>(null)
const dialogOpen = ref(false)
const removing = ref<ChecklistTemplate | null>(null)
const deleteOpen = ref(false)
const deletePending = ref(false)
const deleteError = ref('')

function openEditor(template: ChecklistTemplate | null) {
  editing.value = template
  dialogOpen.value = true
}

function askToDelete(template: ChecklistTemplate) {
  removing.value = template
  deleteError.value = ''
  deleteOpen.value = true
}

async function remove() {
  if (deletePending.value || !removing.value) return
  deletePending.value = true
  deleteError.value = ''
  try {
    await $fetch(`/api/checklist-templates/${removing.value.id}`, { method: 'DELETE' })
    deleteOpen.value = false
    removing.value = null
    await refresh()
  } catch (cause: any) {
    deleteError.value = cause?.data?.statusMessage ?? t('common.error')
  } finally {
    deletePending.value = false
  }
}
</script>

<template>
  <section v-if="administrator" class="page-wrap space-y-5">
    <PageHeader :title="t('checklists.title')">
      <template #actions>
        <UButton icon="i-lucide-plus" class="min-h-11" @click="openEditor(null)">{{ t('checklists.create') }}</UButton>
      </template>
    </PageHeader>

    <UAlert v-if="error" color="error" variant="soft" :description="t('checklists.loadError')">
      <template #actions><UButton type="button" color="neutral" variant="soft" class="min-h-11" @click="refresh()">{{ t('checklists.retry') }}</UButton></template>
    </UAlert>
    <div v-else-if="status === 'pending' && !templates.length" class="grid gap-4 md:grid-cols-2">
      <USkeleton v-for="index in 2" :key="index" class="h-32 rounded-2xl" />
    </div>
    <div v-else-if="templates.length" class="grid gap-4 md:grid-cols-2">
      <article v-for="template in templates" :key="template.id" class="surface catalog-card">
        <header class="catalog-card__header">
          <div class="catalog-card__icon"><UIcon name="i-lucide-list-checks" class="size-5" /></div>
          <div class="catalog-card__content"><h2 class="break-words text-lg font-semibold">{{ template.name }}</h2></div>
        </header>
        <div class="catalog-card__body"><ChecklistTemplateList :entries="template.entries" /></div>
        <footer class="catalog-card__footer">
          <UButton type="button" color="neutral" variant="ghost" icon="i-lucide-pencil" class="min-h-11" @click="openEditor(template)">{{ t('checklists.edit') }}</UButton>
          <UDropdownMenu :items="[[{ label: t('common.delete'), icon: 'i-lucide-trash-2', color: 'error', onSelect: () => askToDelete(template) }]]" :content="{ align: 'end' }" :modal="false">
            <UButton type="button" color="neutral" variant="ghost" icon="i-lucide-ellipsis-vertical" :aria-label="template.name" class="min-h-11 min-w-11" />
          </UDropdownMenu>
        </footer>
      </article>
    </div>
    <EmptyState v-else-if="status === 'success'" icon="i-lucide-list-checks" :title="t('checklists.empty')" />

    <ChecklistTemplateDialog v-model:open="dialogOpen" :template="editing" @saved="refresh()" />
    <DeleteConfirmModal v-model:open="deleteOpen" :title="t('checklists.delete')" :description="removing?.name ?? ''" :loading="deletePending" :error="deleteError" @confirm="remove" />
  </section>
</template>
