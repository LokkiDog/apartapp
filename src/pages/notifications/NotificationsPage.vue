<script setup lang="ts">
import { EmptyState, GroupedUserMultiSelect, PageHeader, ResponsiveFormDialog } from '#fsd/shared/ui'
import { useCurrentUser } from '#fsd/shared/auth'
import { useNotificationState, type NotificationItem, type NotificationType } from '#fsd/features/manage-notifications'
import { usePushSubscription } from '#fsd/features/manage-push-subscription'
import { useI18n } from 'vue-i18n'

type Notification = NotificationItem
type Filter = 'all' | 'unread'
type NotificationPage = { items: Notification[]; nextCursor: string | null }
type Recipient = { id: string; name: string; email: string; roles: string[]; status: string }
type Audience = 'all' | 'administrators' | 'cleaners' | 'users'

const currentUser = useCurrentUser()
const { t, locale } = useI18n()
const notificationState = useNotificationState()
const push = usePushSubscription()
const filter = ref<Filter>('unread')
const actionError = ref('')
const itemPendingId = ref<string | null>(null)
const markAllPending = ref(false)
const isAdministrator = computed(() => Boolean(currentUser.value?.roles.includes('administrator')))
const sendOpen = ref(false)
const confirmSendOpen = ref(false)
const sending = ref(false)
const sendError = ref('')
const sendNotice = ref('')
const detail = ref<Notification | null>(null)
const detailOpen = ref(false)
const draft = reactive({ audience: 'all' as Audience, userIds: [] as string[], title: '', body: '' })
const { data: recipientList, status: recipientStatus, error: recipientError } = await useAsyncData(
  'notification-recipients',
  () => isAdministrator.value && sendOpen.value ? $fetch<Recipient[]>('/api/users') : Promise.resolve([]),
  { server: false, default: () => [], watch: [currentUser, sendOpen] }
)
const activeRecipients = computed(() => (recipientList.value ?? []).filter(user => user.status === 'active'))
const recipientGroups = computed(() => [
  { role: 'administrator', label: t('common.administrators') },
  { role: 'cleaner', label: t('common.cleaners') },
  { role: 'specialist', label: t('notifications.groupSpecialists') },
  { role: 'manager', label: t('apartments.managers') }
])
const audienceOptions = computed(() => [
  { label: t('notifications.audienceAll'), value: 'all' },
  { label: t('notifications.audienceAdministrators'), value: 'administrators' },
  { label: t('notifications.audienceCleaners'), value: 'cleaners' },
  { label: t('notifications.audienceUsers'), value: 'users' }
])
const recipientCount = computed(() => {
  if (draft.audience === 'all') return activeRecipients.value.length
  if (draft.audience === 'administrators') return activeRecipients.value.filter(user => user.roles.includes('administrator')).length
  if (draft.audience === 'cleaners') return activeRecipients.value.filter(user => user.roles.includes('cleaner')).length
  return activeRecipients.value.filter(user => draft.userIds.includes(user.id)).length
})
const { data: firstPage, refresh, status, error: loadError } = await useAsyncData(
  'notifications',
  () => currentUser.value ? $fetch<NotificationPage>('/api/notifications', { query: { paginated: true, limit: 30 } }) : Promise.resolve({ items: [], nextCursor: null }),
  { server: false, default: () => ({ items: [], nextCursor: null }), watch: [currentUser] }
)
const items = ref<Notification[]>([])
const nextCursor = ref<string | null>(null)
const loadMorePending = ref(false)
const hasLoaded = ref(status.value === 'success')
watch(status, value => {
  if (value === 'success') hasLoaded.value = true
})
watch(firstPage, page => {
  const latestIds = new Set(page.items.map(item => item.id))
  items.value = [...page.items, ...items.value.filter(item => !latestIds.has(item.id))]
  nextCursor.value = page.nextCursor
}, { immediate: true })

const localeCode = computed(() => locale.value === 'he' ? 'he-IL' : locale.value === 'en' ? 'en-US' : 'ru-RU')
const unreadCount = computed(() => items.value.filter(item => !item.readAt).length)
const filteredItems = computed(() => filter.value === 'unread' ? items.value.filter(item => !item.readAt) : items.value)
const visibleError = computed(() => {
  const cause = loadError.value as any
  return actionError.value || cause?.data?.statusMessage || cause?.message || ''
})
const pushDescription = computed(() => t(`notifications.push${push.description.value[0]!.toUpperCase()}${push.description.value.slice(1)}`))

const notificationAppearance: Record<NotificationType, { icon: string; className: string }> = {
  stay_changed: { icon: 'i-lucide-calendar-range', className: 'bg-[var(--color-primary-soft)] text-[var(--color-primary)]' },
  stay_conflict: { icon: 'i-lucide-calendar-sync', className: 'bg-[#fff4d7] text-[#9a5b10]' },
  work_assigned: { icon: 'i-lucide-clipboard-check', className: 'bg-[#edf3f7] text-[#356882]' },
  work_rescheduled: { icon: 'i-lucide-calendar-clock', className: 'bg-[#fff4d7] text-[#9a5b10]' },
  work_canceled: { icon: 'i-lucide-circle-x', className: 'bg-[#f1f3f2] text-[#647a70]' },
  problem: { icon: 'i-lucide-circle-alert', className: 'bg-[#ffebec] text-[#b63843]' },
  manager_expense_report_published: { icon: 'i-lucide-receipt', className: 'bg-[#e8f1f7] text-[#356882]' },
  cleaning_changed: { icon: 'i-lucide-broom', className: 'bg-[var(--color-primary-soft)] text-[var(--color-primary)]' },
  task_resolved: { icon: 'i-lucide-circle-check', className: 'bg-[#e8f1f7] text-[#356882]' },
  task_returned: { icon: 'i-lucide-rotate-ccw', className: 'bg-[#fff4d7] text-[#9a5b10]' },
  guest_message: { icon: 'i-lucide-message-circle', className: 'bg-[var(--color-primary-soft)] text-[var(--color-primary)]' },
  manual: { icon: 'i-lucide-megaphone', className: 'bg-[var(--color-primary-soft)] text-[var(--color-primary)]' }
}

function dateKey(value: string) {
  const date = new Date(value)
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

function groupLabel(key: string) {
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (key === dateKey(today.toISOString())) return t('common.today')
  if (key === dateKey(yesterday.toISOString())) return t('notifications.yesterday')
  return new Intl.DateTimeFormat(localeCode.value, { dateStyle: 'long' }).format(new Date(`${key}T12:00:00`))
}

const groups = computed(() => {
  const result = new Map<string, Notification[]>()
  for (const item of filteredItems.value) {
    const key = dateKey(item.createdAt)
    result.set(key, [...(result.get(key) ?? []), item])
  }
  return [...result].map(([key, groupItems]) => ({ key, label: groupLabel(key), items: groupItems }))
})

function formatTime(value: string) {
  return new Intl.DateTimeFormat(localeCode.value, { hour: '2-digit', minute: '2-digit' }).format(new Date(value))
}

function errorMessage(cause: any) {
  return cause?.data?.statusMessage ?? cause?.data?.message ?? cause?.message ?? t('common.error')
}

function markLocallyRead(ids: string[]) {
  const readAt = new Date().toISOString()
  items.value = items.value.map(item => ids.includes(item.id) ? { ...item, readAt } : item)
  notificationState.revision.value += 1
}

async function retry() {
  actionError.value = ''
  await refresh()
}

async function loadMore() {
  if (!nextCursor.value || loadMorePending.value) return
  loadMorePending.value = true
  try {
    const page = await $fetch<NotificationPage>('/api/notifications', { query: { paginated: true, limit: 30, cursor: nextCursor.value } })
    const known = new Set(items.value.map(item => item.id))
    items.value.push(...page.items.filter(item => !known.has(item.id)))
    nextCursor.value = page.nextCursor
  } finally {
    loadMorePending.value = false
  }
}

async function read(item: Notification) {
  if (itemPendingId.value || markAllPending.value) return
  actionError.value = ''
  itemPendingId.value = item.id
  try {
    if (!item.readAt) {
      await $fetch(`/api/notifications/${item.id}/read`, { method: 'POST' })
      markLocallyRead([item.id])
    }
    if (item.href) await navigateTo(item.href)
    else {
      detail.value = item
      detailOpen.value = true
    }
  } catch (cause: any) {
    actionError.value = errorMessage(cause)
  } finally {
    itemPendingId.value = null
  }
}

function requestSend() {
  if (sending.value || recipientStatus.value !== 'success') return
  sendError.value = ''
  if (!draft.title.trim() || !draft.body.trim()) {
    sendError.value = t('notifications.fillMessage')
    return
  }
  if (!recipientCount.value) {
    sendError.value = t('notifications.noRecipients')
    return
  }
  confirmSendOpen.value = true
}

async function sendNotification() {
  if (sending.value) return
  sending.value = true
  sendError.value = ''
  try {
    const result = await $fetch<{ count: number }>('/api/notifications/send', {
      method: 'POST',
      body: {
        audience: draft.audience,
        userIds: draft.audience === 'users' ? draft.userIds : [],
        title: draft.title.trim(),
        body: draft.body.trim()
      }
    })
    confirmSendOpen.value = false
    sendOpen.value = false
    sendNotice.value = t('notifications.sent', { count: result.count })
    Object.assign(draft, { audience: 'all', userIds: [], title: '', body: '' })
    await refresh()
  } catch (cause: any) {
    confirmSendOpen.value = false
    sendError.value = errorMessage(cause)
  } finally {
    sending.value = false
  }
}

async function markAllRead() {
  if (!unreadCount.value || markAllPending.value) return
  actionError.value = ''
  markAllPending.value = true
  try {
    await $fetch('/api/notifications/read-all', { method: 'POST' })
    markLocallyRead(items.value.filter(item => !item.readAt).map(item => item.id))
  } catch (cause: any) {
    actionError.value = errorMessage(cause)
  } finally {
    markAllPending.value = false
  }
}

watch(notificationState.revision, () => {
  void refresh()
})
</script>

<template>
  <section class="page-wrap space-y-6">
    <PageHeader :title="t('notifications.title')">
      <template v-if="isAdministrator" #actions>
        <UButton icon="i-lucide-send" class="min-h-11" @click="sendNotice = ''; sendError = ''; sendOpen = true">{{ t('notifications.send') }}</UButton>
      </template>
    </PageHeader>

    <div class="mx-auto max-w-4xl space-y-4">
      <UAlert v-if="sendNotice" color="success" variant="soft" :description="sendNotice" />
      <div v-if="!hasLoaded && (status === 'idle' || status === 'pending')" class="space-y-5" aria-busy="true">
        <div class="flex items-center justify-between gap-3"><USkeleton class="h-11 w-44 rounded-xl" /><USkeleton class="h-11 w-36 rounded-xl" /></div>
        <section v-for="group in 2" :key="group" class="space-y-2">
          <USkeleton class="h-5 w-24 rounded" />
          <div class="notification-list surface overflow-hidden">
            <div v-for="item in 2" :key="item" class="flex min-h-18 items-center gap-3 px-4 py-3 sm:px-5">
              <USkeleton class="size-10 shrink-0 rounded-xl" />
              <span class="min-w-0 flex-1 space-y-1"><USkeleton class="h-4 w-2/5 rounded" /><USkeleton class="h-3 w-4/5 rounded" /></span>
              <USkeleton class="h-4 w-10 shrink-0 rounded" />
            </div>
          </div>
        </section>
      </div>

      <template v-else>
        <UAlert v-if="visibleError" color="error" orientation="horizontal" variant="soft" icon="i-lucide-circle-alert" :description="visibleError">
          <template #actions><UButton color="error" variant="ghost" size="sm" icon="i-lucide-refresh-cw" @click="retry">{{ t('notifications.retry') }}</UButton></template>
        </UAlert>

        <UAlert v-if="push.visible.value" color="primary" variant="soft" icon="i-lucide-bell-ring" :title="t('notifications.pushTitle')" :description="pushDescription">
          <template #actions>
            <UButton v-if="push.canSubscribe.value" size="sm" class="min-h-11 active:scale-[0.96] transition-transform" color="primary" :loading="push.pending.value" icon="i-lucide-bell-ring" @click="push.subscribe">{{ t('notifications.enablePush') }}</UButton>
            <UButton v-else-if="push.canUnsubscribe.value" size="sm" class="min-h-11 active:scale-[0.96] transition-transform" color="neutral" variant="soft" :loading="push.pending.value" icon="i-lucide-bell-off" @click="push.unsubscribe">{{ t('notifications.disablePush') }}</UButton>
          </template>
        </UAlert>

        <div v-if="items.length" class="surface flex flex-wrap items-center justify-between gap-3 p-2 sm:p-3">
          <div class="flex min-h-11 items-center gap-1 rounded-xl bg-[var(--color-surface-muted)] p-1" role="group" :aria-label="t('notifications.title')">
            <UButton size="sm" :color="filter === 'all' ? 'primary' : 'neutral'" :variant="filter === 'all' ? 'solid' : 'ghost'" :aria-pressed="filter === 'all'" @click="filter = 'all'">{{ t('notifications.all', { count: items.length }) }}</UButton>
            <UButton size="sm" :color="filter === 'unread' ? 'primary' : 'neutral'" :variant="filter === 'unread' ? 'solid' : 'ghost'" :aria-pressed="filter === 'unread'" @click="filter = 'unread'">{{ t('notifications.unread', { count: unreadCount }) }}</UButton>
          </div>
          <UButton color="neutral" variant="ghost" icon="i-lucide-check-check" :loading="markAllPending" :disabled="!unreadCount || Boolean(itemPendingId)" @click="markAllRead">{{ t('notifications.markAllRead') }}</UButton>
        </div>

        <div v-if="groups.length" class="space-y-5">
          <section v-for="group in groups" :key="group.key" class="space-y-2">
            <h2 class="px-1 text-sm font-semibold text-[var(--color-muted)]">{{ group.label }}</h2>
            <div class="notification-list surface overflow-hidden">
              <button
                v-for="item in group.items"
                :key="item.id"
                type="button"
                class="interactive-row group relative flex min-h-18 w-full items-center gap-3 px-4 py-3 text-start transition-[background-color] duration-150 hover:bg-[var(--color-surface-muted)] focus-visible:z-10 focus-visible:bg-[var(--color-primary-soft)] focus-visible:outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--color-primary)] disabled:cursor-progress sm:px-5"
                :class="{ 'notification-row--unread': !item.readAt }"
                :disabled="Boolean(itemPendingId) || markAllPending"
                @click="read(item)"
              >
                <span class="grid size-10 shrink-0 place-items-center rounded-xl transition-[scale] duration-150 group-active:scale-[.96]" :class="notificationAppearance[item.type].className">
                  <UIcon :name="notificationAppearance[item.type].icon" class="size-5" />
                </span>
                <span class="block min-w-0 flex-1 text-start">
                  <strong class="block truncate leading-5" :class="item.readAt ? 'font-semibold' : 'font-bold'">{{ item.title }}</strong>
                  <span class="mt-0.5 block truncate text-sm leading-5 text-[var(--color-muted)]">{{ item.body }}</span>
                </span>
                <UIcon v-if="itemPendingId === item.id" name="i-lucide-loader-circle" class="size-4 shrink-0 animate-spin text-[var(--color-muted)]" />
                <time v-else class="min-w-11 shrink-0 text-end text-xs tabular-nums text-[var(--color-muted)]" :datetime="item.createdAt">{{ formatTime(item.createdAt) }}</time>
              </button>
            </div>
          </section>
          <UButton v-if="nextCursor" block color="neutral" variant="soft" :loading="loadMorePending" @click="loadMore">{{ t('common.more') }}</UButton>
        </div>

        <EmptyState v-else-if="filter === 'unread'" icon="i-lucide-check-check" :title="t('notifications.emptyUnreadTitle')" :description="t('notifications.emptyUnreadDescription')" />
        <EmptyState v-else icon="i-lucide-bell" :title="t('notifications.emptyTitle')" :description="t('notifications.emptyDescription')" />
      </template>
    </div>
    <ResponsiveFormDialog confirm-outside-close :outside-close-blocked="sending" v-model:open="sendOpen" :title="t('notifications.sendTitle')" :modal="true" :overlay="true">
      <template #body>
        <form id="notification-send-form" class="form-grid" @submit.prevent="requestSend">
          <UFormField :label="t('notifications.audience')" required>
            <USelect v-model="draft.audience" :items="audienceOptions" class="w-full" />
          </UFormField>
          <UFormField v-if="draft.audience === 'users'" :label="t('notifications.users')" required>
            <GroupedUserMultiSelect
              v-model="draft.userIds"
              :members="activeRecipients"
              :groups="recipientGroups"
              :placeholder="t('notifications.chooseUsers')"
              :search-placeholder="t('notifications.searchUsers')"
              :unmatched-label="t('notifications.users')"
              :close-on-select="false"
              show-email
            />
          </UFormField>
          <UFormField :label="t('notifications.messageTitle')" required>
            <UInput v-model="draft.title" class="w-full" maxlength="120" />
          </UFormField>
          <UFormField :label="t('notifications.messageBody')" required class="w-full">
            <UTextarea v-model="draft.body" class="w-full" :rows="6" maxlength="2000" />
          </UFormField>
          <p class="text-sm text-[var(--color-muted)]">{{ t('notifications.recipientCount', { count: recipientCount }) }}</p>
          <UAlert v-if="recipientError" color="error" variant="soft" :description="t('notifications.recipientsLoadError')" />
          <UAlert v-if="sendError" color="error" variant="soft" :description="sendError" />
        </form>
      </template>
      <template #footer>
        <div class="form-actions form-actions--footer">
          <UButton color="neutral" variant="ghost" :disabled="sending" @click="sendOpen = false">{{ t('common.cancel') }}</UButton>
          <UButton type="submit" form="notification-send-form" :loading="sending" :disabled="recipientStatus !== 'success' || !recipientCount">{{ t('notifications.send') }}</UButton>
        </div>
      </template>
    </ResponsiveFormDialog>
    <UModal v-model:open="confirmSendOpen" :title="t('notifications.confirmTitle')">
      <template #body>
        <div class="space-y-5">
          <p class="text-sm">{{ t('notifications.confirmDescription', { count: recipientCount }) }}</p>
          <div class="form-actions">
            <UButton color="neutral" variant="ghost" :disabled="sending" @click="confirmSendOpen = false">{{ t('common.cancel') }}</UButton>
            <UButton :loading="sending" :disabled="!recipientCount" @click="sendNotification">{{ t('notifications.send') }}</UButton>
          </div>
        </div>
      </template>
    </UModal>
    <UModal v-model:open="detailOpen" :title="detail?.title ?? ''">
      <template #body>
        <p class="whitespace-pre-wrap break-words">{{ detail?.body }}</p>
      </template>
    </UModal>
  </section>
</template>

<style scoped>
.notification-list > * + * {
  border-top: 1px solid var(--color-line);
}

.notification-row--unread {
  background-color: color-mix(in srgb, var(--color-primary-soft) 70%, var(--color-line));
}

.notification-row--unread:not(:disabled):hover {
  background-color: color-mix(in srgb, var(--color-primary-soft) 45%, var(--color-line));
}
.notification-row--unread:not(:disabled):active {
  background-color: var(--color-primary-soft);
}
</style>
