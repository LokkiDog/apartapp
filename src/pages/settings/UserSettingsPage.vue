<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { ExpenseApartment } from '@contracts/expense'
import { isApartmentOwnerEligible, type UserRole } from '@contracts/crm'
import { userNameUpdateSchema, userRoleUpdateSchema, type UserSettings } from '@contracts/user-settings'
import { useCurrentUser, useCurrentUserScope } from '#fsd/shared/auth'
import { ConfirmActionModal, CopyField, EmptyState, ResponsiveFormDialog } from '#fsd/shared/ui'
import ExpenseApartmentSelect from './ui/ExpenseApartmentSelect.vue'

const { t } = useI18n()
const route = useRoute()
const currentUser = useCurrentUser()
const userScope = useCurrentUserScope()
const isAdministrator = computed(() => currentUser.value?.roles.includes('administrator') === true)
if (!isAdministrator.value) await navigateTo('/')

const id = String(route.params.id)
const endpoint = `/api/users/${encodeURIComponent(id)}`
const listPath = '/settings/users'
const { data: member, status, error: loadError, refresh } = await useAsyncData(
  computed(() => `user-settings:${userScope.value}:${id}`),
  () => isAdministrator.value ? $fetch<UserSettings>(endpoint) : Promise.resolve(null),
  { server: false, default: () => null, deep: true }
)
const listLink = computed(() => ({ path: listPath, query: member.value?.status === 'archived' ? { archive: '1' } : {} }))
const canEdit = computed(() => !!member.value && member.value.status !== 'archived' && !member.value.isSuperuser)
const canEditRole = computed(() => canEdit.value && member.value?.id !== currentUser.value?.id)
const canEditExpenses = computed(() => canEdit.value && member.value?.roles.includes('specialist'))
const vikaEnabled = computed(() => currentUser.value?.vikaEnabled === true)
const canEditVika = computed(() => vikaEnabled.value && canEdit.value && member.value?.roles.some(role => role === 'manager' || role === 'administrator'))
const canSendPasswordReset = computed(() => isAdministrator.value && member.value?.status === 'active' && !member.value.isSuperuser && member.value.id !== currentUser.value?.id)
const roleLabel = computed(() => member.value?.roles.map(role => t(`roles.${role}`)).join(', '))
const statusTone = computed(() => {
  switch (member.value?.status) {
    case 'active': return 'success'
    case 'invited': return 'warning'
    case 'blocked': return 'danger'
    default: return 'neutral'
  }
})

const name = ref('')
const roleSection = ref<HTMLDetailsElement | null>(null)
const selectedRole = ref<UserRole>()
const availableRoles: UserRole[] = ['manager', 'cleaner', 'specialist', 'administrator']
const roleOptions = computed(() => availableRoles.map(value => ({ value, label: t(`roles.${value}`) })))
const currentRole = computed(() => member.value?.roles.length === 1 ? member.value.roles[0] : undefined)
const roleChanged = computed(() => selectedRole.value !== undefined && selectedRole.value !== currentRole.value)
const losesOwnerAccess = computed(() => !!selectedRole.value && !isApartmentOwnerEligible([selectedRole.value]))
const expenseForm = reactive({ expensesEnabled: false, expenseApartmentIds: null as string[] | null })
const busy = ref<'name' | 'role' | 'expenses' | 'vika' | 'archive' | 'restore' | 'invite' | 'passwordReset' | 'delete' | null>(null)
const errors = reactive({ name: '', role: '', expenses: '', vika: '', action: '', delete: '' })
const notices = reactive({ name: '', expenses: '', vika: '', action: '' })
const copied = ref(false)
const deleteOpen = ref(false)
const passwordResetOpen = ref(false)
const passwordResetError = ref('')
const passwordResetRetryAt = ref(0)
const confirmationName = ref('')
const countdownNow = ref(Date.now())
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => { timer = setInterval(() => { countdownNow.value = Date.now() }, 1000) })
onBeforeUnmount(() => { if (timer) clearInterval(timer) })
watch(userScope, () => {
  passwordResetOpen.value = false
  passwordResetRetryAt.value = 0
  if (roleSection.value) roleSection.value.open = false
  errors.role = ''
})
watch(currentRole, value => { selectedRole.value = value }, { immediate: true })

watch(member, (value) => {
  name.value = value?.name ?? ''
  expenseForm.expensesEnabled = value?.expensesEnabled ?? false
  expenseForm.expenseApartmentIds = value?.expenseApartmentIds ? [...value.expenseApartmentIds] : null
  copied.value = false
}, { immediate: true })

const { data: apartments, status: apartmentsStatus, error: apartmentsError, refresh: refreshApartments } = await useAsyncData(
  computed(() => `user-settings-apartments:${userScope.value}`),
  () => isAdministrator.value && canEditExpenses.value ? $fetch<ExpenseApartment[]>('/api/expenses/apartments') : Promise.resolve([]),
  { server: false, default: () => [], watch: [canEditExpenses] }
)
const normalizedName = computed(() => name.value.trim())
const nameChanged = computed(() => normalizedName.value !== member.value?.name)
const expensesChanged = computed(() => {
  const previous = member.value?.expenseApartmentIds ?? null
  const next = expenseForm.expenseApartmentIds
  return expenseForm.expensesEnabled !== member.value?.expensesEnabled ||
    (previous === null || next === null ? previous !== next : previous.length !== next.length || previous.some(id => !next.includes(id)))
})
const resendWaitSeconds = computed(() => {
  const availableAt = member.value?.invitationResendAvailableAt
  return availableAt ? Math.max(0, Math.ceil((Date.parse(availableAt) - countdownNow.value) / 1000)) : 0
})
const passwordResetWaitSeconds = computed(() => Math.max(0, Math.ceil((passwordResetRetryAt.value - countdownNow.value) / 1000)))

const menu = computed<DropdownMenuItem[][]>(() => {
  const target = member.value
  if (!target || target.isSuperuser || target.id === currentUser.value?.id) return []
  if (target.status === 'archived') return [[
    { label: t('users.restoreAction'), icon: 'i-lucide-archive-restore', onSelect: () => void changeStatus('restore') },
    { label: t('users.deleteAction'), icon: 'i-lucide-trash-2', color: 'error', onSelect: askToDelete }
  ]]

  const items: DropdownMenuItem[] = []
  if (target.status === 'invited') items.push({
    label: resendWaitSeconds.value ? t('users.resendInviteIn', { seconds: resendWaitSeconds.value }) : t('users.resendInvite'),
    icon: resendWaitSeconds.value ? 'i-lucide-clock-3' : 'i-lucide-send',
    disabled: resendWaitSeconds.value > 0,
    onSelect: () => void resendInvite()
  })
  if (canSendPasswordReset.value) items.push({
    label: t('users.sendPasswordReset'),
    icon: 'i-lucide-key-round',
    onSelect: () => {
      passwordResetError.value = ''
      passwordResetOpen.value = true
    }
  })
  items.push({ label: t('users.archiveAction'), icon: 'i-lucide-archive', onSelect: () => void changeStatus('archive') })
  return [items]
})

function requestError(cause: unknown) {
  const message = (cause as { data?: { statusMessage?: string } } | null)?.data?.statusMessage
  return message || t('common.error')
}

async function copyEmail() {
  if (!member.value) return
  try {
    await navigator.clipboard.writeText(member.value.email)
    copied.value = true
  } catch {
    errors.action = t('common.error')
  }
}

async function saveName() {
  const target = member.value
  if (!target || busy.value || !canEdit.value || !nameChanged.value) return
  const input = userNameUpdateSchema.safeParse({ name: name.value })
  errors.name = ''
  notices.name = ''
  if (!input.success) {
    errors.name = t('users.nameLength')
    return
  }
  busy.value = 'name'
  try {
    const result = await $fetch<Pick<UserSettings, 'name'>>(`${endpoint}/name`, { method: 'PATCH', body: input.data })
    if (member.value !== target) return
    target.name = result.name
    name.value = result.name
    if (currentUser.value?.id === target.id) currentUser.value = { ...currentUser.value, name: result.name }
    notices.name = t('users.nameSaved')
  } catch (cause) { errors.name = requestError(cause) }
  finally { busy.value = null }
}

function resetRole() {
  selectedRole.value = currentRole.value
  errors.role = ''
}

function closeRole() {
  resetRole()
  if (!roleSection.value) return
  roleSection.value.open = false
  roleSection.value.querySelector('summary')?.focus()
}

async function saveRole() {
  const target = member.value
  if (!target || busy.value || !canEditRole.value || !roleChanged.value) return
  const input = userRoleUpdateSchema.safeParse({ role: selectedRole.value })
  if (!input.success) return

  const scope = userScope.value
  busy.value = 'role'
  errors.role = ''
  errors.action = ''
  notices.action = ''
  try {
    const result = await $fetch<Pick<UserSettings, 'roles' | 'isVika'>>(`${endpoint}/role`, { method: 'PATCH', body: input.data })
    if (member.value !== target || userScope.value !== scope) return
    target.roles = result.roles
    target.isVika = result.isVika
    notices.action = t('users.roleSaved')
    closeRole()
  } catch (cause) {
    if (member.value !== target || userScope.value !== scope) return
    const code = (cause as { data?: { data?: { code?: string } } } | null)?.data?.data?.code
    errors.role = code === 'LAST_ACTIVE_ADMINISTRATOR' ? t('users.lastActiveAdministrator') : requestError(cause)
  } finally { busy.value = null }
}

async function saveExpenses() {
  const target = member.value
  if (!target || busy.value || !canEditExpenses.value || !expensesChanged.value || apartmentsStatus.value !== 'success') return
  const apartmentIds = expenseForm.expenseApartmentIds
  const selected = apartmentIds === null ? null : apartmentIds.filter(id => apartments.value.some(apartment => apartment.id === id))
  errors.expenses = ''
  notices.expenses = ''
  if (expenseForm.expensesEnabled && selected?.length === 0) {
    errors.expenses = t('users.expenseChooseOne')
    return
  }
  busy.value = 'expenses'
  try {
    const result = await $fetch<Pick<UserSettings, 'expensesEnabled' | 'expenseApartmentIds'>>(`${endpoint}/expenses`, {
      method: 'PATCH',
      body: { expensesEnabled: expenseForm.expensesEnabled, expenseApartmentIds: selected }
    })
    if (member.value !== target) return
    target.expensesEnabled = result.expensesEnabled
    target.expenseApartmentIds = result.expenseApartmentIds
    expenseForm.expenseApartmentIds = result.expenseApartmentIds ? [...result.expenseApartmentIds] : null
    notices.expenses = t('users.expensesSaved')
  } catch (cause) { errors.expenses = requestError(cause) }
  finally { busy.value = null }
}

async function setVika(isVika: boolean) {
  const target = member.value
  if (!target || busy.value || !canEditVika.value) return
  busy.value = 'vika'
  errors.vika = ''
  notices.vika = ''
  try {
    const result = await $fetch<Pick<UserSettings, 'isVika'>>(`${endpoint}/vika`, { method: 'PATCH', body: { isVika } })
    if (member.value !== target) return
    target.isVika = result.isVika
    notices.vika = t(result.isVika ? 'users.vikaAssigned' : 'users.vikaRemoved')
  } catch (cause) { errors.vika = requestError(cause) }
  finally { busy.value = null }
}

async function changeStatus(action: 'archive' | 'restore') {
  if (!member.value || busy.value) return
  busy.value = action
  errors.action = ''
  notices.action = ''
  try {
    if (action === 'archive') await $fetch(`${endpoint}/archive`, { method: 'POST' })
    else await $fetch(`${endpoint}/restore`, { method: 'POST' })
    await refresh()
    notices.action = t(action === 'archive' ? 'users.archived' : 'users.active')
  } catch (cause) { errors.action = requestError(cause) }
  finally { busy.value = null }
}

async function resendInvite() {
  const target = member.value
  if (!target || busy.value || resendWaitSeconds.value > 0) return
  busy.value = 'invite'
  errors.action = ''
  notices.action = ''
  try {
    const result = await $fetch<{ invitationResendAvailableAt: string }>(`${endpoint}/resend-invitation`, { method: 'POST' })
    if (member.value !== target) return
    target.invitationResendAvailableAt = result.invitationResendAvailableAt
    countdownNow.value = Date.now()
    notices.action = t('users.inviteResent')
  } catch (cause) { errors.action = requestError(cause) }
  finally { busy.value = null }
}

async function sendPasswordReset() {
  if (busy.value || !canSendPasswordReset.value || passwordResetWaitSeconds.value) return
  const scope = userScope.value
  busy.value = 'passwordReset'
  errors.action = ''
  notices.action = ''
  passwordResetError.value = ''
  try {
    await $fetch(`${endpoint}/send-password-reset`, { method: 'POST' })
    if (userScope.value !== scope) return
    passwordResetOpen.value = false
    notices.action = t('users.passwordResetSent')
  } catch (cause) {
    if (userScope.value !== scope) return
    const failure = cause as { response?: { status: number }; data?: { data?: { retryAfterSeconds?: number } } } | null
    const retryAfter = failure?.data?.data?.retryAfterSeconds
    if (failure?.response?.status === 429 && retryAfter && retryAfter > 0) {
      countdownNow.value = Date.now()
      passwordResetRetryAt.value = countdownNow.value + retryAfter * 1000
    } else {
      passwordResetError.value = t('users.passwordResetError')
    }
  } finally { busy.value = null }
}

function askToDelete() {
  confirmationName.value = ''
  errors.delete = ''
  deleteOpen.value = true
}

async function deletePermanently() {
  if (!member.value || busy.value || confirmationName.value.trim() !== member.value.name) return
  busy.value = 'delete'
  errors.delete = ''
  try {
    await $fetch(endpoint, { method: 'DELETE', body: { confirmationName: confirmationName.value } })
    deleteOpen.value = false
    await navigateTo({ path: listPath, query: { archive: '1' } }, { replace: true })
  } catch (cause) { errors.delete = requestError(cause) }
  finally { busy.value = null }
}
</script>

<template>
  <section v-if="isAdministrator" class="page-wrap member-page">
    <UButton :to="listLink" color="primary" variant="ghost" icon="i-lucide-arrow-left" class="member-back min-h-11">
      {{ t('users.title') }}
    </UButton>

    <div v-if="!member && (status === 'pending' || status === 'idle')" class="grid gap-4" role="status" :aria-label="t('operations.loading')">
      <USkeleton class="h-24 w-full rounded-2xl" />
      <USkeleton class="h-56 w-full rounded-2xl" />
    </div>
    <EmptyState v-else-if="loadError?.statusCode === 404" icon="i-lucide-user-round-x" :title="t('users.notFound')" />
    <UAlert v-else-if="loadError" color="error" variant="soft" :description="t('common.error')">
      <template #actions><UButton class="min-h-11" @click="refresh()">{{ t('users.expenseRetry') }}</UButton></template>
    </UAlert>

    <template v-else-if="member">
      <header class="member-header">
        <div class="member-identity">
          <span class="member-avatar" aria-hidden="true"><UIcon name="i-lucide-user-round" /></span>
          <div class="min-w-0">
            <h1>{{ member.name }}</h1>
            <CopyField :value="member.email" :copy-label="t('common.copy')" :copied="copied" variant="ghost" class="member-email" @copy="copyEmail" />
          </div>
        </div>
        <p class="member-role">{{ roleLabel }}</p>
        <p class="member-status">
          <span class="member-status-dot" :data-tone="statusTone" aria-hidden="true" />
          {{ t(`users.${member.status}`) }}
        </p>
        <UDropdownMenu v-if="menu.length" :items="menu" :content="{ align: 'end' }">
          <UButton color="neutral" variant="ghost" icon="i-lucide-ellipsis" class="member-menu size-11 justify-center" :aria-label="t('users.actions')" :disabled="!!busy" />
        </UDropdownMenu>
      </header>

      <UAlert v-if="errors.action" color="error" variant="soft" :description="errors.action" role="alert" />
      <UAlert v-else-if="notices.action" color="success" variant="soft" :description="notices.action" role="status" />

      <section v-if="canEdit" class="surface member-settings" aria-labelledby="member-settings-title">
        <h2 id="member-settings-title">{{ t('nav.settings') }}</h2>

        <details>
          <summary>
            <span>{{ t('users.name') }}</span>
            <span class="member-summary-value">{{ member.name }}</span>
            <UIcon name="i-lucide-chevron-down" class="member-chevron" aria-hidden="true" />
          </summary>
          <form @submit.prevent="saveName">
            <div class="member-fields">
              <UFormField :label="t('users.name')" :ui="{ root: 'member-field-row', container: 'member-field-control' }">
                <UInput v-model="name" class="min-h-11 w-full" autocomplete="off" maxlength="200" required :disabled="!!busy" @update:model-value="errors.name = ''; notices.name = ''" />
              </UFormField>
            </div>
            <div class="member-footer">
              <p v-if="errors.name" class="text-error" role="alert">{{ errors.name }}</p>
              <p v-else-if="notices.name" class="text-success" role="status">{{ notices.name }}</p>
              <UButton type="submit" class="min-h-11" :loading="busy === 'name'" :disabled="!!busy || !nameChanged">{{ t('common.save') }}</UButton>
            </div>
          </form>
        </details>

        <details v-if="canEditRole" ref="roleSection" @toggle="!roleSection?.open && !busy && resetRole()">
          <summary>
            <span>{{ t('users.role') }}</span>
            <span class="member-summary-value">{{ roleLabel }}</span>
            <UIcon name="i-lucide-chevron-down" class="member-chevron" aria-hidden="true" />
          </summary>
          <form @submit.prevent="saveRole">
            <div class="member-fields">
              <UFormField :label="t('users.newRole')" :ui="{ root: 'member-field-row', container: 'member-field-control' }">
                <USelect
                  v-model="selectedRole"
                  :items="roleOptions"
                  :placeholder="t('users.selectRole')"
                  :disabled="!!busy"
                  :ui="{ item: 'min-h-11 text-left' }"
                  class="w-full"
                  @update:model-value="errors.role = ''"
                />
              </UFormField>
              <p class="text-sm text-muted">
                {{ t(member.roles.length > 1 ? 'users.roleReplacesExisting' : 'users.roleAccessHelp') }}
              </p>
              <p v-if="selectedRole === 'administrator' && roleChanged" class="text-sm text-warning">
                {{ t('users.administratorRoleHelp') }}
              </p>
              <p v-if="losesOwnerAccess && isApartmentOwnerEligible(member.roles)" class="text-sm text-warning">
                {{ t('users.roleRemovesOwnership') }}
              </p>
              <p v-if="vikaEnabled && losesOwnerAccess && member.isVika" class="text-sm text-warning">{{ t('users.roleClearsVika') }}</p>
            </div>
            <div class="member-footer">
              <p v-if="errors.role" class="text-error" role="alert">{{ errors.role }}</p>
              <div class="form-actions">
                <UButton type="button" color="neutral" variant="ghost" class="min-h-11" :disabled="!!busy" @click="closeRole">{{ t('common.cancel') }}</UButton>
                <UButton type="submit" class="min-h-11" :loading="busy === 'role'" :disabled="!!busy || !roleChanged">{{ t('common.save') }}</UButton>
              </div>
            </div>
          </form>
        </details>

        <details v-if="canEditExpenses" open>
          <summary>
            <span>{{ t('expenses.title') }}</span>
            <span class="member-summary-value">{{ t(member.expensesEnabled ? 'users.expensesEnabled' : 'users.expensesDisabled') }}</span>
            <UIcon name="i-lucide-chevron-down" class="member-chevron" aria-hidden="true" />
          </summary>
          <form @submit.prevent="saveExpenses">
            <div class="member-fields">
              <USwitch
                v-model="expenseForm.expensesEnabled"
                size="xl"
                :label="t('users.expensesAccess')"
                :disabled="!!busy"
                :ui="{ root: 'member-switch-row', container: 'member-switch-control', wrapper: 'member-switch-label', label: 'font-normal' }"
                @update:model-value="errors.expenses = ''; notices.expenses = ''"
              />
              <UFormField :label="t('users.apartments')" :ui="{ root: 'member-field-row', container: 'member-field-control' }">
                <USkeleton v-if="apartmentsStatus === 'pending' || apartmentsStatus === 'idle'" class="h-11 w-full rounded-[10px]" />
                <UAlert v-else-if="apartmentsError" color="error" variant="soft" :description="t('common.error')">
                  <template #actions><UButton class="min-h-11" @click="refreshApartments()">{{ t('users.expenseRetry') }}</UButton></template>
                </UAlert>
                <ExpenseApartmentSelect
                  v-else
                  v-model="expenseForm.expenseApartmentIds"
                  :apartments="apartments"
                  :disabled="!expenseForm.expensesEnabled || !!busy"
                  @update:model-value="errors.expenses = ''; notices.expenses = ''"
                />
              </UFormField>
            </div>
            <div class="member-footer">
              <p v-if="errors.expenses" class="text-error" role="alert">{{ errors.expenses }}</p>
              <p v-else-if="notices.expenses" class="text-success" role="status">{{ notices.expenses }}</p>
              <UButton type="submit" class="min-h-11" :loading="busy === 'expenses'" :disabled="!!busy || apartmentsStatus !== 'success' || !expensesChanged">
                {{ t('common.save') }}
              </UButton>
            </div>
          </form>
        </details>

        <details v-if="canEditVika">
          <summary>
            <span>{{ t('users.vikaAccount') }}</span>
            <span v-if="member.isVika" class="member-summary-value">{{ t('users.vikaAssigned') }}</span>
            <UIcon name="i-lucide-chevron-down" class="member-chevron" aria-hidden="true" />
          </summary>
          <div class="member-fields">
            <USwitch :model-value="member.isVika" :label="t('users.vikaAccount')" :disabled="!!busy" class="min-h-11 items-center" @update:model-value="setVika" />
            <p v-if="errors.vika" class="text-error" role="alert">{{ errors.vika }}</p>
            <p v-else-if="notices.vika" class="text-success" role="status">{{ notices.vika }}</p>
          </div>
        </details>
      </section>

      <ConfirmActionModal
        v-if="canSendPasswordReset"
        v-model:open="passwordResetOpen"
        :title="t('users.sendPasswordReset')"
        :description="t('users.passwordResetConfirm', { email: member.email })"
        :confirm-label="t('auth.sendLink')"
        :loading="busy === 'passwordReset'"
        :confirm-disabled="!!passwordResetWaitSeconds"
        :error="passwordResetWaitSeconds ? t('users.resendInviteIn', { seconds: passwordResetWaitSeconds }) : passwordResetError"
        @confirm="sendPasswordReset"
      />

      <ResponsiveFormDialog v-model:open="deleteOpen" :title="t('users.deleteAction')" :dismissible="busy !== 'delete'">
        <template #body>
          <form id="delete-member-form" class="grid gap-4" @submit.prevent="deletePermanently">
            <UAlert color="error" variant="soft" :title="t('common.irreversible')" />
            <UFormField :label="t('users.confirmName', { name: member.name })">
              <UInput v-model="confirmationName" autocomplete="off" class="min-h-11 w-full" :disabled="busy === 'delete'" />
            </UFormField>
            <UAlert v-if="errors.delete" color="error" variant="soft" :description="errors.delete" role="alert" />
          </form>
        </template>
        <template #footer>
          <div class="form-actions form-actions--footer">
            <UButton type="button" color="neutral" variant="ghost" class="min-h-11" :disabled="busy === 'delete'" @click="deleteOpen = false">{{ t('common.cancel') }}</UButton>
            <UButton type="submit" form="delete-member-form" color="error" class="min-h-11" :loading="busy === 'delete'" :disabled="!!busy || confirmationName.trim() !== member.name">{{ t('common.delete') }}</UButton>
          </div>
        </template>
      </ResponsiveFormDialog>
    </template>
  </section>
</template>

<style scoped>
.member-page { display: grid; gap: 1.5rem; align-content: start; }
.member-back { justify-self: start; margin-inline-start: -0.625rem; font-weight: 650; }
.member-header {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto auto;
  gap: clamp(0.75rem, 2.4vw, 2rem);
  align-items: center;
  border-bottom: 1px solid var(--color-line);
  padding-bottom: 1.5rem;
}
.member-identity { display: flex; align-items: center; gap: 1rem; min-width: 0; }
.member-identity h1 {
  margin: 0;
  font-size: clamp(1.5rem, 2.8vw, 2.1rem);
  font-weight: 750;
  line-height: 1.12;
  overflow-wrap: anywhere;
}
.member-avatar {
  display: grid;
  place-items: center;
  flex: none;
  width: clamp(2.75rem, 5.5vw, 4.5rem);
  aspect-ratio: 1;
  border-radius: 50%;
  background: var(--color-primary-soft);
  color: var(--color-ink);
}
.member-avatar > span { width: 56%; height: 56%; }
.member-email { width: 100%; max-width: min(100%, calc(1em * 24)); }
.member-email :deep(input) { padding-inline: 0; color: var(--color-muted); text-overflow: ellipsis; }
.member-role, .member-status { margin: 0; font-size: 1rem; }
.member-role, .member-status { border-inline-start: 1px solid var(--color-line); padding-inline-start: clamp(0.75rem, 2.4vw, 2rem); }
.member-status { display: flex; align-items: center; gap: 0.625rem; }
.member-status-dot { width: 0.625rem; height: 0.625rem; flex: none; border-radius: 50%; background: var(--tone-neutral-ink); }
.member-status-dot[data-tone="success"] { background: var(--tone-success-ink); }
.member-status-dot[data-tone="warning"] { background: var(--tone-warning-ink); }
.member-status-dot[data-tone="danger"] { background: var(--tone-danger-ink); }
.member-menu { grid-column: 4; }
.member-settings { overflow: hidden; --settings-label: minmax(10rem, 34%); }
.member-settings h2 {
  padding: 0.875rem 1.5rem;
  margin: 0;
  font-size: 1.125rem;
  line-height: 1.2;
  font-weight: 700;
}
.member-settings details { border-top: 1px solid var(--color-line); }
.member-settings summary {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, auto) 1.25rem;
  align-items: center;
  min-height: 3rem;
  gap: 1rem;
  padding: 0.625rem 1.5rem;
  cursor: pointer;
  font-size: 1rem;
  font-weight: 650;
  list-style: none;
  transition: background-color 120ms ease;
}
.member-settings summary::-webkit-details-marker { display: none; }
@media (hover: hover) { .member-settings summary:hover { background-color: var(--color-surface-muted); } }
.member-settings summary:active { background-color: var(--color-primary-soft); }
.member-settings summary:focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }
.member-summary-value { max-width: min(52vw, 32rem); color: var(--color-muted); font-size: 0.875rem; font-weight: 400; text-align: end; overflow-wrap: anywhere; }
.member-chevron { grid-column: 3; width: 1.25rem; height: 1.25rem; transition: transform 120ms ease; }
details[open] > summary .member-chevron { transform: rotate(180deg); }
.member-fields { display: grid; gap: 0.75rem; padding: 0.5rem 1.5rem 1.5rem; }
.member-settings :deep(.member-field-row), .member-settings :deep(.member-switch-row) {
  display: grid;
  grid-template-columns: var(--settings-label) minmax(0, 1fr);
  column-gap: 0.5rem;
  align-items: center;
  min-height: 2.75rem;
}
.member-settings :deep(.member-field-control) { margin-top: 0; min-width: 0; }
.member-settings :deep(.member-field-row label), .member-settings :deep(.member-switch-row label) {
  color: var(--color-ink);
  font-size: 1rem;
  font-weight: 400;
}
.member-settings :deep(.member-switch-label) { grid-row: 1; grid-column: 1; }
.member-settings :deep(.member-switch-control) { grid-row: 1; grid-column: 2; justify-self: start; }
.member-settings :deep(.member-switch-row [data-slot="base"]) { position: relative; }
.member-settings :deep(.member-switch-row [data-slot="base"]::after) { content: ""; position: absolute; inset: -0.625rem 0; }
.member-footer {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  justify-content: space-between;
  border-top: 1px solid var(--color-line);
  padding: 1rem 1.5rem;
}
.member-footer > button { margin-inline-start: auto; flex-shrink: 0; justify-content: center; min-width: 8.25rem; }
.member-footer .form-actions { margin-inline-start: auto; }
.member-footer:has(.form-actions) { flex-wrap: wrap; }
@media (max-width: 700px) {
  .member-page { gap: 1rem; }
  .member-header { grid-template-columns: minmax(0, 1fr) auto auto; gap: 0.25rem 0.75rem; padding-bottom: 0.875rem; }
  .member-identity { grid-column: 1 / 3; gap: 0.625rem; }
  .member-role, .member-status { border: 0; padding: 0; font-size: 0.875rem; }
  .member-menu { grid-column: 3; grid-row: 1; align-self: start; }
  .member-settings h2, .member-settings summary, .member-fields, .member-footer { padding-inline: 1rem; }
  .member-settings summary { gap: 0.625rem; grid-template-columns: minmax(0, 1fr) minmax(0, auto) 1.25rem; }
  .member-settings :deep(.member-field-row) { grid-template-columns: 1fr; row-gap: 0.375rem; }
  .member-settings :deep(.member-switch-row) { grid-template-columns: minmax(0, 1fr) auto; }
}
@media (prefers-reduced-motion: reduce) {
  .member-settings summary, .member-chevron { transition: none; }
}
</style>
