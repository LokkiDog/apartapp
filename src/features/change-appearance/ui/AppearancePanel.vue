<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { colorSchema, defaultAppearance, type AppearanceColor } from '@contracts/appearance'
import { appearanceKey, appearanceStyle, fixContrast, palettes, textIssues } from '#fsd/shared/appearance'

defineProps<{ compact?: boolean }>()
const { t } = useI18n()
const appearance = inject(appearanceKey, null)
const open = ref(false)
const ready = computed(() => appearance?.status.value === 'ready')
const pending = ref(false)
const failed = ref(false)
const draft = ref({ ...defaultAppearance })
const active = ref<AppearanceColor>()
const hex = ref('')
const groups = {
  background: ['canvas', 'surface', 'primary'],
  text: ['ink', 'muted'],
  bookings: ['arrival', 'staying', 'departure'],
  calendar: ['today']
} as const
const samples = ['#ffffff', '#f4f7f5', '#c9ebdf', '#94cffa', '#dac7ff', '#ffdfae', '#febfc4', '#23705b', '#006c96', '#7145ad', '#915128', '#a23b45', '#576f65', '#173326']
const issues = computed(() => textIssues(draft.value))
const invalid = computed(() => active.value && !colorSchema.safeParse(hex.value).success)
const preview = computed(() => ({ ...appearanceStyle(draft.value), fontSize: draft.value.scale * 0.16 + 'px' }))
const palette = computed(() => Object.entries(palettes).find(([, values]) =>
  Object.keys(values).every(k => k === 'scale' || values[k as AppearanceColor] === draft.value[k as AppearanceColor]))?.[0])

function edit(key?: AppearanceColor) {
  active.value = key
  hex.value = key ? draft.value[key] : ''
}
function setColor(value: string) {
  hex.value = value
  if (active.value && colorSchema.safeParse(value).success) draft.value[active.value] = value.toLowerCase()
}
function resetDraft() {
  if (!appearance) return
  draft.value = { ...appearance.current.value }
  failed.value = false
  edit()
}
watch(ready, value => {
  if (value && open.value) resetDraft()
})
function start() {
  resetDraft()
  open.value = true
  if (appearance?.status.value === 'idle') void appearance.load()
}
async function save() {
  if (!appearance || !ready.value || pending.value || invalid.value || issues.value.length) return
  failed.value = false
  pending.value = true
  try {
    await appearance.save({ ...draft.value })
    open.value = false
  } catch {
    failed.value = true
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <template v-if="appearance">
    <UButton
      v-if="compact"
      type="button"
      class="topbar-action shrink-0"
      color="neutral"
      variant="ghost"
      icon="i-lucide-palette"
      :title="t('appearance.title')"
      :aria-label="t('appearance.title')"
      aria-haspopup="dialog"
      @click="start"
    />
    <section v-else class="surface flex flex-wrap items-center gap-3 p-4 sm:p-5">
      <UIcon name="i-lucide-palette" class="size-6" />
      <h2 class="text-lg font-semibold">{{ t('appearance.title') }}</h2>
      <UButton class="ms-auto" color="neutral" variant="outline" aria-haspopup="dialog" @click="start">{{ t('appearance.configure') }}</UButton>
    </section>
    <USlideover v-model:open="open" :modal="true" :overlay="true" :title="t('appearance.title')" :dismissible="!pending" :close="!pending" :ui="{ content: 'w-full max-w-full sm:max-w-md', body: 'p-3 sm:p-4', footer: 'p-3 sm:p-4' }">
      <template #body>
        <div v-if="appearance.status.value === 'error'" class="flex flex-wrap items-center gap-3">
          <p role="alert" class="text-sm text-error">{{ t('appearance.loadError') }}</p>
          <UButton color="neutral" variant="outline" @click="appearance.load">{{ t('appearance.retry') }}</UButton>
        </div>
        <p v-else-if="!ready" role="status" class="text-sm text-muted">{{ t('appearance.loading') }}</p>
        <template v-else>
          <div class="sample" :style="preview">
            <div class="sample-panel">
              <strong>{{ t('appearance.bookings') }}</strong>
              <span class="sample-button">{{ t('common.save') }}</span>
              <div class="sample-dates">
                <span v-for="n in 7" :key="n" :class="{ selected: n === 2, today: n === 3 }">{{ n + 10 }}</span>
              </div>
            </div>
            <div class="sample-stays">
              <span v-for="(key, i) in groups.bookings" :key="key" :style="{ background: draft[key], color: 'var(--calendar-' + key + '-ink)' }">
                <b>A-10{{ i + 1 }}</b>{{ t('appearance.' + key) }}
              </span>
            </div>
          </div>
          <fieldset :disabled="pending" class="min-w-0">
            <h3>{{ t('appearance.palettes') }}</h3>
            <div class="grid grid-cols-3 gap-1">
              <button v-for="(colors, name) in palettes" :key="name" type="button" class="palette" :aria-pressed="palette === name" @click="draft = { ...colors, scale: draft.scale }; edit()">
                <span :style="{ background: 'linear-gradient(110deg,' + colors.primary + ' 42%,' + colors.today + ' 42% 71%,' + colors.canvas + ' 71%)' }" />
                {{ t('appearance.' + name) }}
              </button>
            </div>
            <section v-for="(keys, group) in groups" :key="group">
              <h3>{{ t('appearance.' + group) }}</h3>
              <label v-if="group === 'text'" class="flex flex-wrap items-center gap-2 text-sm">
                {{ t('appearance.scale') }}
                <input v-model.number="draft.scale" type="range" min="90" max="125" step="5" class="h-[44px] min-w-20 flex-1 cursor-pointer accent-primary">
                <output class="tabular-nums">{{ draft.scale }}%</output>
              </label>
              <div v-for="key in keys" :key="key" class="color-row">
                <div class="flex items-center gap-1 py-1">
                  <button type="button" class="color-trigger flex min-w-0 flex-1 items-center gap-2 text-start text-sm" :aria-expanded="active === key" @click="edit(active === key ? undefined : key)">
                    <span class="swatch" :style="{ background: draft[key] }" />
                    <span class="min-w-0 [overflow-wrap:anywhere]">{{ t('appearance.' + key) }}</span>
                    <span class="ms-auto shrink-0 font-mono text-xs text-muted">{{ draft[key] }}</span>
                  </button>
                  <UButton color="neutral" variant="ghost" icon="i-lucide-rotate-ccw" class="min-w-[44px]" :aria-label="t('appearance.reset') + ' — ' + t('appearance.' + key)" @click="draft[key] = defaultAppearance[key]; edit()" />
                </div>
                <div v-if="active === key" class="pb-2">
                  <div class="flex items-center gap-2">
                    <input type="color" :value="draft[key]" class="size-[44px] cursor-pointer" :aria-label="t('appearance.' + key)" @input="setColor(($event.target as HTMLInputElement).value)">
                    <UInput :model-value="hex" dir="ltr" maxlength="7" class="min-w-0 flex-1" :aria-label="'HEX — ' + t('appearance.' + key)" :aria-invalid="!!invalid" @update:model-value="setColor(String($event))" />
                  </div>
                  <p v-if="invalid" role="alert" class="text-sm text-error">{{ t('appearance.hex') }}</p>
                  <div class="flex flex-wrap">
                    <button v-for="color in samples" :key="color" type="button" class="grid size-[44px] place-items-center" :aria-label="color" :aria-pressed="draft[key] === color" @click="setColor(color)">
                      <span class="swatch" :style="{ background: color }" />
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </fieldset>
        </template>
      </template>
      <template #footer>
        <div v-if="ready" class="w-full">
          <div v-if="issues.length" role="alert" class="text-sm">
            {{ t('appearance.contrast') }} ({{ issues.map(key => t('appearance.' + key)).join(', ') }})
            <UButton variant="link" @click="draft = fixContrast(draft); edit()">{{ t('appearance.fix') }}</UButton>
          </div>
          <p v-if="failed" role="alert" class="mb-2 text-sm text-error">{{ t('appearance.error') }}</p>
          <div class="form-actions form-actions--footer flex-wrap gap-1">
            <UButton class="col-span-2 sm:me-auto" variant="ghost" color="neutral" :disabled="pending" @click="draft = { ...defaultAppearance }; edit()">{{ t('appearance.reset') }}</UButton>
            <UButton variant="outline" color="neutral" :disabled="pending" @click="open = false">{{ t('common.cancel') }}</UButton>
            <UButton :loading="pending" :disabled="!!invalid || !!issues.length || pending" @click="save">{{ t('common.save') }}</UButton>
          </div>
        </div>
      </template>
    </USlideover>
  </template>
</template>

<style scoped>
.form-actions { gap: 6px; }
.color-row button:focus-visible, .palette:focus-visible { outline: 2px solid var(--color-primary-text); outline-offset: 1px; }
.color-row input:hover { outline: 1px solid var(--color-primary-text); }
.color-row input:active { outline-width: 2px; }
.sample { position: sticky; top: 0; z-index: 3; background: var(--color-canvas); color: var(--color-ink); padding: 10px; border-radius: 14px; box-shadow: inset 0 0 0 1px var(--color-line); }
.sample-panel { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; background: var(--color-surface); border-radius: 10px; padding: 8px; font-size: .9em; }
.sample-button, .selected { background: var(--color-primary); color: var(--color-primary-ink); }
.sample-button { margin-inline-start: auto; border-radius: 7px; padding: 4px 8px; }
.sample-dates, .sample-stays { display: grid; width: 100%; gap: 4px; text-align: center; }
.sample-dates { grid-template-columns: repeat(7, 1fr); color: var(--color-muted); font-size: .9em; }
.sample-dates span { padding: 3px 0; border-radius: 6px; }
.today { background: var(--calendar-today-bg); color: var(--calendar-today-ink); }
.sample-stays { margin-top: 6px; grid-template-columns: repeat(3, minmax(0, 1fr)); font-size: .76em; overflow-wrap: anywhere; }
.sample-stays span { border-radius: 8px; padding: 6px 2px; }
.sample-stays b { display: block; }
h3 { margin: 16px 0 4px; font-weight: 650; }
.color-trigger { padding: 6px var(--row-inset); }
.color-row { border-bottom: 1px solid var(--color-line); }
fieldset button { cursor: pointer; min-height: 44px; border-radius: 9px; }
fieldset button:not([data-slot]):hover { background-color: var(--color-surface-muted); }
fieldset button:not([data-slot]):active { background-color: var(--color-primary-soft); }
.palette { font-size: .72rem; overflow-wrap: anywhere; padding: 8px; }
.palette span { display: block; height: 24px; border-radius: 6px; margin-bottom: 4px; }
.swatch { width: 26px; height: 26px; border-radius: 50%; flex: none; box-shadow: inset 0 0 0 1px #80808055; }
fieldset button[aria-pressed=true] { box-shadow: inset 0 0 0 2px var(--color-primary); }
@media (max-height: 680px) { .sample { position: static; } }
</style>
