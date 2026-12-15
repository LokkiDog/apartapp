<script setup lang="ts">
import type { UserSettings } from '@contracts/user-settings'
import { PageHeader, EmptyState, StatusBadge, ResponsiveFormDialog } from '#fsd/shared/ui'
import { useCurrentUser } from '#fsd/shared/auth'
import { useI18n } from 'vue-i18n'

const currentUser = useCurrentUser()
const { t } = useI18n()
const route = useRoute()
if (!currentUser.value?.roles.includes('administrator')) await navigateTo('/')

type Member = Pick<UserSettings, 'id' | 'name' | 'email' | 'roles' | 'status' | 'isVika'>
const { data: users, refresh, status } = await useAsyncData('settings-users', () => currentUser.value ? $fetch<Member[]>('/api/users') : Promise.resolve([]), { server: false, default: () => [], watch: [currentUser] })
const open = ref(false)
const pending = ref(false)
const error = ref('')
const notice = ref('')
const showArchived = computed(() => route.query.archive === '1')
const vikaEnabled = computed(() => currentUser.value?.vikaEnabled === true)
const search = ref('')
const form = reactive({ name: '', email: '', roles: ['manager'] as string[], locale: 'ru' as 'ru' | 'en' | 'he' })
const roleOptions = computed(() => [{ label: t('roles.manager'), value: 'manager' }, { label: t('roles.cleaner'), value: 'cleaner' }, { label: t('roles.specialist'), value: 'specialist' }, { label: t('roles.administrator'), value: 'administrator' }])
const localeOptions = [{ label: 'Русский', value: 'ru' }, { label: 'English', value: 'en' }, { label: 'עברית', value: 'he' }]
const roleLabels = computed<Record<string, string>>(() => ({ administrator: t('roles.administrator'), manager: t('roles.manager'), cleaner: t('roles.cleaner'), specialist: t('roles.specialist') }))
const visibleUsers = computed(() => {
  const query = search.value.trim().toLocaleLowerCase()

  return (users.value ?? []).filter((member) => {
    const matchesStatus = showArchived.value ? member.status === 'archived' : member.status !== 'archived'
    const matchesSearch = !query || [member.name, member.email].some(value => value.toLocaleLowerCase().includes(query))
    return matchesStatus && matchesSearch
  })
})
const statusLabel = (status: string) => ({ active: t('users.active'), invited: t('users.invited'), blocked: t('users.blocked'), archived: t('users.archived') }[status] ?? status)
const statusColor = (status: string) => ({ active: 'success', invited: 'warning', blocked: 'danger', archived: 'neutral' }[status] ?? 'neutral') as 'success' | 'warning' | 'danger' | 'neutral'
const mobileRoleLabel = (member: Member) => member.roles[0] ? roleLabels.value[member.roles[0]] ?? member.roles[0] : ''
async function invite() {
  pending.value = true; error.value = ''; notice.value = ''
  try {
    await $fetch('/api/users/invite', { method: 'POST', body: form })
    notice.value = t('users.inviteSent')
    Object.assign(form, { name: '', email: '', roles: ['manager'], locale: 'ru' })
    open.value = false
    await refresh()
  } catch (cause: any) { error.value = cause?.data?.statusMessage ?? t('common.error') }
  finally { pending.value = false }
}
</script>

<template>
  <section class="page-wrap space-y-6">
    <PageHeader :title="t('users.title')"><template #actions><UButton color="neutral" variant="ghost" icon="i-lucide-archive" :to="{ path: '/settings/users', query: showArchived ? {} : { archive: '1' } }">{{ showArchived ? t('users.current') : t('users.archive') }}</UButton><UButton icon="i-lucide-user-plus" @click="open = true">{{ t('users.invite') }}</UButton></template></PageHeader>
    <UAlert v-if="notice" color="success" variant="soft" :description="notice" icon="i-lucide-circle-check" />
    <UAlert v-if="error && !open" color="error" variant="soft" :description="error" />
    <UInput v-if="status !== 'pending' && users.length" v-model="search" icon="i-lucide-search" :placeholder="t('users.search')" :aria-label="t('users.search')" class="w-full sm:max-w-sm" />
    <div v-if="status === 'pending'" class="grid gap-3"><USkeleton v-for="item in 3" :key="item" class="h-20 rounded-2xl" /></div>
    <div v-else-if="visibleUsers.length" class="user-list surface px-3 sm:px-6">
      <NuxtLink v-for="member in visibleUsers" :key="member.id" :to="`/settings/users/${member.id}`" class="user-list-row user-list-link">
        <div class="user-list-row__identity"><div class="user-list-row__name"><p class="user-list-row__name-text truncate font-semibold">{{ member.name }}<span v-if="vikaEnabled && member.isVika" class="user-list-row__vika-marker" role="img" :aria-label="t('users.vikaAccount')"><span aria-hidden="true">·</span><strong aria-hidden="true" class="user-list-row__vika-letter">В</strong></span></p></div><p class="truncate text-sm text-[var(--color-muted)]">{{ member.email }}</p></div>
        <div class="user-list-row__roles"><UBadge v-for="role in member.roles" :key="role" color="neutral" variant="soft" class="user-list-row__role user-list-row__role--desktop">{{ roleLabels[role] ?? role }}</UBadge><UBadge v-if="mobileRoleLabel(member)" color="neutral" variant="soft" class="user-list-row__role user-list-row__role--mobile" :title="mobileRoleLabel(member)">{{ mobileRoleLabel(member) }}</UBadge><UBadge v-if="member.roles.length > 1" color="neutral" variant="soft" class="user-list-row__role user-list-row__role--mobile">+{{ member.roles.length - 1 }}</UBadge></div>
        <div class="user-list-row__status"><span class="user-list-row__status-dot" :data-tone="statusColor(member.status)" role="img" :aria-label="statusLabel(member.status)" /><StatusBadge :tone="statusColor(member.status)" :label="statusLabel(member.status)" class="user-list-row__status-badge" /></div>
        <UIcon name="i-lucide-chevron-right" class="size-4 justify-self-center text-muted rtl:rotate-180" aria-hidden="true" />
      </NuxtLink>
    </div>
    <EmptyState v-else icon="i-lucide-users" :title="showArchived ? t('users.emptyArchive') : t('users.emptyTitle')" :description="showArchived ? t('users.emptyArchiveDescription') : t('users.emptyDescription')" />
    <ResponsiveFormDialog confirm-outside-close :outside-close-blocked="pending" v-model:open="open" :title="t('users.new')" :modal="true" :overlay="true"><template #body><form id="user-invite-form" class="form-grid" @submit.prevent="invite"><UFormField :label="t('users.name')"><UInput v-model="form.name" required /></UFormField><UFormField label="Email" :help="t('users.emailHelp')"><UInput v-model="form.email" type="email" required /></UFormField><UFormField :label="t('users.roles')"><USelect :model-value="form.roles[0]" :items="roleOptions" class="w-full" @update:model-value="value => form.roles = [String(value)]" /></UFormField><UFormField :label="t('users.inviteLanguage')"><USelect v-model="form.locale" :items="localeOptions" class="w-full" /></UFormField><UAlert v-if="error" color="error" variant="soft" :description="error" /></form></template><template #footer><div class="form-actions form-actions--footer"><UButton type="button" color="neutral" variant="ghost" @click="open = false">{{ t('users.cancel') }}</UButton><UButton type="submit" form="user-invite-form" :loading="pending">{{ t('users.sendInvite') }}</UButton></div></template></ResponsiveFormDialog>
  </section>
</template>

<style scoped>
.user-list-link {
  border-radius: 0.5rem;
  cursor: pointer;
  transition: background-color 120ms ease;
}
@media (hover: hover) {
  .user-list-link:hover { background-color: var(--color-surface-muted); }
}
.user-list-link:active { background-color: var(--color-primary-soft); }
.user-list-link:focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }
</style>
