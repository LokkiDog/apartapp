<script setup lang="ts">
import type { FormErrorEvent } from '@nuxt/ui'
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { checklistTemplateItemCount, maxChecklistTemplateItems, type ChecklistTemplateEntry } from '@contracts/crm'
import ChecklistEditorRow from './ChecklistEditorRow.vue'
import { useChecklistDrag } from './use-checklist-drag'

type Item = { id: number; label: string }
type Group = Item & { items: Item[]; expanded: boolean }
type Entry = Item | Group

const props = withDefaults(defineProps<{ disabled?: boolean; name?: string; title?: string; titleAs?: 'h3' | 'h4' }>(), { name: 'defaultChecklist', titleAs: 'h3' })
const idPrefix = useId()
const model = defineModel<ChecklistTemplateEntry[]>({ required: true })
const { t } = useI18n()
let nextId = 0
function newItem(label = ''): Item {
  return { id: nextId++, label }
}
const firstGroup = model.value.findIndex(entry => typeof entry !== 'string')
const entries = ref<Entry[]>(model.value.map((entry, index) => typeof entry === 'string'
  ? newItem(entry)
  : { ...newItem(entry.name), items: entry.items.map(newItem), expanded: index === firstGroup }))
const editingId = ref<number | null>(null)
const moveAnnouncement = ref('')
const full = computed(() => checklistTemplateItemCount(model.value) >= maxChecklistTemplateItems)
const { preview, source, target, start, cancel } = useChecklistDrag()

function publish() {
  model.value = entries.value.map(entry => 'items' in entry
    ? { name: entry.label, items: entry.items.map(item => item.label) }
    : entry.label)
}

function edit(item: Item) {
  cancel()
  editingId.value = item.id
}

function finish(item: Item) {
  if (editingId.value === item.id) editingId.value = null
}

function updateLabel(item: Item, label: string) {
  item.label = label
  publish()
}

function addItem(items = entries.value) {
  const item = newItem()
  items.push(item)
  publish()
  edit(item)
}

function addGroup() {
  const group = { ...newItem(), items: [newItem()], expanded: true }
  entries.value.push(group)
  publish()
  edit(group)
}

function remove(items: Item[], index: number) {
  cancel()
  items.splice(index, 1)
  publish()
}

function move(items: Item[], from: number, to: number) {
  if (from === to || to < 0 || to >= items.length) return
  const [item] = items.splice(from, 1)
  if (!item) return
  items.splice(to, 0, item)
  publish()
  moveAnnouncement.value = t('apartmentTypes.checklistEntryMoved', { name: item.label, position: to + 1, total: items.length })
}

function drag(event: PointerEvent, item: Item, items: Item[]) {
  editingId.value = null
  start(event, item.label, (from, to) => move(items, from, to))
}

function toggle(group: Group) {
  cancel()
  if (group.expanded && group.items.some(item => item.id === editingId.value)) editingId.value = null
  group.expanded = !group.expanded
}

function rowClasses(item: Item) {
  const id = String(item.id)
  return {
    'checklist-drag-source': source.value?.dataset.checklistRow === id,
    'checklist-drop-before': target.value?.row.dataset.checklistRow === id && target.value.before,
    'checklist-drop-after': target.value?.row.dataset.checklistRow === id && !target.value.before
  }
}

function revealErrors(event: FormErrorEvent) {
  for (const error of event.errors) {
    if (!error.name?.startsWith(`${props.name}.`)) continue
    const match = error.name.slice(props.name.length + 1).match(/^(\d+)(?:\.items(?:\.(\d+))?|\.name)?$/)
    if (!match) continue
    const entry = entries.value[Number(match[1])]
    if (!entry) continue
    if ('items' in entry) entry.expanded = true
    if (error === event.errors[0]) {
      editingId.value = 'items' in entry && match[2] !== undefined
        ? entry.items[Number(match[2])]?.id ?? entry.id
        : entry.id
    }
  }
}

defineExpose({ revealErrors })
</script>

<template>
  <section class="space-y-2" :aria-label="title ?? t('common.checklist')">
    <component :is="titleAs" class="font-semibold">{{ title ?? t('common.checklist') }}</component>
    <UFormField :name="name">
      <div data-checklist-list role="list" class="space-y-2">
        <div
          v-for="(entry, index) in entries"
          :key="entry.id"
          :data-checklist-row="entry.id"
          role="listitem"
          class="checklist-sort-row rounded-xl border border-[var(--color-line)]"
          :class="rowClasses(entry)"
        >
          <ChecklistEditorRow
            :name="`${name}.${index}${'items' in entry ? '.name' : ''}`"
            :model-value="entry.label"
            :editing="editingId === entry.id"
            :group="'items' in entry ? { expanded: entry.expanded, contentId: `${idPrefix}-group-${entry.id}`, count: entry.items.length } : undefined"
            :disabled="disabled"
            :first="index === 0"
            :last="index === entries.length - 1"
            removable
            class="rounded-xl"
            :class="{ 'rounded-b-none': 'items' in entry && entry.expanded }"
            @update:model-value="updateLabel(entry, $event)"
            @edit="edit(entry)"
            @finish="finish(entry)"
            @move="direction => move(entries, index, index + direction)"
            @remove="remove(entries, index)"
            @drag="event => drag(event, entry, entries)"
            @toggle="'items' in entry && toggle(entry)"
          />
          <div
            v-if="'items' in entry"
            v-show="entry.expanded"
            :id="`${idPrefix}-group-${entry.id}`"
            class="border-t border-[var(--color-line)] ps-3"
          >
            <div data-checklist-list role="list" class="divide-y divide-[var(--color-line)]">
              <div
                v-for="(item, itemIndex) in entry.items"
                :key="item.id"
                :data-checklist-row="item.id"
                role="listitem"
                class="checklist-sort-row"
                :class="rowClasses(item)"
              >
                <ChecklistEditorRow
                  :name="`${name}.${index}.items.${itemIndex}`"
                  :model-value="item.label"
                  :editing="editingId === item.id"
                  :disabled="disabled"
                  :first="itemIndex === 0"
                  :last="itemIndex === entry.items.length - 1"
                  :removable="entry.items.length > 1"
                  @update:model-value="updateLabel(item, $event)"
                  @edit="edit(item)"
                  @finish="finish(item)"
                  @move="direction => move(entry.items, itemIndex, itemIndex + direction)"
                  @remove="remove(entry.items, itemIndex)"
                  @drag="event => drag(event, item, entry.items)"
                />
              </div>
            </div>
            <UButton
              type="button"
              color="primary"
              variant="ghost"
              icon="i-lucide-plus"
              :disabled="disabled || full"
              class="my-1"
              @click="addItem(entry.items)"
            >{{ t('apartmentTypes.addChecklistItem') }}</UButton>
          </div>
        </div>
      </div>
    </UFormField>
    <div class="flex flex-wrap gap-x-2">
      <UButton type="button" color="neutral" variant="ghost" icon="i-lucide-plus" :disabled="disabled || full" @click="addItem()">
        {{ t('apartmentTypes.addChecklistItem') }}
      </UButton>
      <UButton type="button" color="primary" variant="soft" icon="i-lucide-folder-plus" :disabled="disabled || full" @click="addGroup">
        {{ t('apartmentTypes.addGroup') }}
      </UButton>
    </div>
    <p role="status" class="sr-only">{{ moveAnnouncement }}</p>
    <Teleport to="body">
      <div
        v-if="preview"
        aria-hidden="true"
        class="pointer-events-none fixed z-50 flex max-w-[min(18rem,calc(100vw-1rem))] items-center gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-sm font-medium shadow-[var(--shadow-overlay)]"
        :style="{ left: `clamp(0.5rem, ${preview.x + 12}px, 100vw - min(18rem, 100vw - 1rem) - 0.5rem)`, top: `clamp(0rem, ${preview.y - 20}px, 100dvh - 3rem)` }"
      >
        <UIcon name="i-lucide-grip-vertical" class="size-4 shrink-0" />
        <span class="truncate">{{ preview.label || t('common.action') }}</span>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.checklist-sort-row {
  position: relative;
}

.checklist-drag-source {
  opacity: 0.45;
}

.checklist-drop-before::before,
.checklist-drop-after::after {
  position: absolute;
  z-index: 1;
  inset-inline: 0;
  height: 2px;
  border-radius: 1px;
  background: var(--color-primary);
  content: '';
  pointer-events: none;
}

.checklist-drop-before::before {
  inset-block-start: -2px;
}

.checklist-drop-after::after {
  inset-block-end: -2px;
}
</style>
