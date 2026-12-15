<script setup lang="ts">
import type { AppLocale } from '@contracts/crm'
import { useCurrentUser } from '#fsd/shared/auth'

const { locale, setLocale, t } = useI18n()
const toast = useToast()
const user = useCurrentUser()
const choices: Array<{ code: AppLocale; label: string }> = [
  { code: 'ru', label: 'Русский' },
  { code: 'en', label: 'English' },
  { code: 'he', label: 'עברית' }
]
const pending = ref(false)

const items = computed(() => [choices.map(choice => ({
  label: choice.label,
  type: 'checkbox' as const,
  checked: locale.value === choice.code,
  onSelect: () => { void selectLocale(choice.code) }
}))])

async function selectLocale(next: AppLocale) {
  if (next === locale.value || pending.value) return
  const previous = locale.value as AppLocale
  pending.value = true
  await setLocale(next)
  if (user.value) {
    try {
      await $fetch('/api/users/me/locale', { method: 'PATCH', body: { locale: next } })
      await useUserSession().fetch()
    } catch {
      await setLocale(previous)
      toast.add({ title: t('common.localeSaveError'), color: 'error' })
    }
  }
  pending.value = false
}

</script>

<template>
  <UDropdownMenu :items="items" :content="{ align: 'end', sideOffset: 8 }" :modal="false">
    <UButton
      color="neutral"
      variant="ghost"
      trailing-icon="i-lucide-chevron-down"
      class="cursor-pointer topbar-action language-switcher"
      :aria-label="`${t('common.language')}: ${choices.find(choice => choice.code === locale)?.label}`"
      :loading="pending"
    >
      <span class="language-switcher__label">{{ choices.find(choice => choice.code === locale)?.label }}</span>
    </UButton>
  </UDropdownMenu>
</template>
