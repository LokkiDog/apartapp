// @vitest-environment happy-dom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { computed, defineComponent, nextTick, reactive, ref, useId, watch } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import type { ChecklistConfiguration, ChecklistItem, ChecklistTemplate } from '../shared/contracts/crm'
import type { Apartment } from '../src/entities/apartment'
import type { Cleaning } from '../src/entities/cleaning'
import ChecklistConfigurationField from '../src/entities/checklist/ui/ChecklistConfigurationField.vue'
import WorkChecklistField from '../src/entities/checklist/ui/WorkChecklistField.vue'
import CleaningFormSlideover from '../src/features/manage-cleaning/ui/CleaningFormSlideover.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('#fsd/shared/auth', () => ({
  useCurrentUser: () => ref({ id: 'admin', roles: ['administrator'] }),
  useCurrentUserScope: () => ref('test-admin')
}))
vi.mock('#fsd/shared/ui', () => ({
  ResponsiveFormDialog: defineComponent({
    props: ['open', 'title'],
    template: '<Teleport to="body"><section v-if="open" role="dialog" :aria-label="title"><slot name="body" /><slot name="footer" /></section></Teleport>'
  }),
  DateInput: true, GroupedUserMultiSelect: true, MoneyInput: true
}))
vi.mock('#fsd/entities/apartment', () => ({ ApartmentSelect: { render: () => null } }))
vi.mock('#fsd/shared/lib', async importOriginal => ({
  ...await importOriginal<typeof import('../src/shared/lib')>(),
  useMoneyFormat: () => ({ formatMoney: String })
}))

const saved: ChecklistTemplate = {
  id: '11111111-1111-4111-8111-111111111111', name: 'Кухня', entries: [{ name: 'Кухня', items: ['Пол'] }]
}
const createdId = '22222222-2222-4222-8222-222222222222'
const form = defineComponent({
  props: ['state', 'validate'],
  emits: ['submit', 'error'],
  methods: {
    submit() {
      const errors = this.validate?.(this.state) ?? []
      if (errors.length) this.$emit('error', { errors })
      else this.$emit('submit', { data: this.state })
    }
  },
  template: '<form @submit.prevent="submit"><slot /></form>'
})
const input = defineComponent({
  props: ['modelValue', 'disabled'],
  emits: ['update:modelValue'],
  template: '<input :disabled="disabled" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)">'
})
const picker = defineComponent({
  props: ['modelValue', 'items'],
  emits: ['update:modelValue'],
  template: '<select :value="modelValue" @change="$emit(\'update:modelValue\', $event.target.value)"><option value=""></option><option v-for="item of items" :key="item.value" :value="item.value">{{ item.label }}</option></select>'
})
const generic = { template: '<div><slot /></div>' }
const stubs = {
  UForm: form, UFormField: generic, UInput: input, USelectMenu: picker, UButton: { template: '<button><slot /></button>' },
  UDropdownMenu: generic, UIcon: true, UAlert: { props: ['description'], template: '<p role="alert">{{ description }}</p>' },
  UFieldGroup: generic, UModal: true, USeparator: true, UCheckbox: true, UTextarea: input,
  DateInput: true, GroupedUserMultiSelect: true, MoneyInput: true
}

let wrapper: VueWrapper | undefined
afterEach(() => {
  wrapper?.unmount()
  vi.unstubAllGlobals()
})

function fakeLibrary() {
  const rows = [saved]
  vi.stubGlobal('$fetch', vi.fn(async (_url, request) => {
    if (request?.method === 'POST') {
      const template = { id: createdId, ...request.body }
      rows.push(template)
      return template
    }
    return [...rows]
  }))
  vi.stubGlobal('useAsyncData', (_key, load) => {
    const data = ref<ChecklistTemplate[]>([])
    const refresh = async () => { data.value = await load() }
    void refresh()
    return { data, status: ref('success'), error: ref(null), refresh }
  })
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('reactive', reactive)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('nextTick', nextTick)
  vi.stubGlobal('useId', useId)
}

function dialog(title: string) {
  const element = document.querySelector<HTMLElement>(`[role="dialog"][aria-label="${title}"]`)
  if (!element) throw new Error(`Dialog not found: ${title}`)
  return element
}

async function click(container: ParentNode, text: string) {
  const button = Array.from(container.querySelectorAll('button')).find(item => item.textContent?.trim() === text)
  if (!button) throw new Error(`Button not found: ${text}`)
  button.click()
  await flushPromises()
}

async function choose(id: string) {
  const select = dialog('checklists.choose').querySelector('select')!
  select.value = id
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await flushPromises()
}

function change(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

it('cancels a nested creation while keeping the parent draft, then saves and attaches a newly named template', async () => {
  fakeLibrary()
  const draft = ref<ChecklistConfiguration>({ entries: ['Свой пункт'], templateIds: [] })
  const parentSubmit = vi.fn()
  const Host = defineComponent({
    components: { ChecklistConfigurationField },
    setup: () => ({ draft, parentSubmit }),
    template: '<form @submit.prevent="parentSubmit"><ChecklistConfigurationField v-model="draft" /></form>'
  })
  const panel = mount(Host, { attachTo: document.body, global: { stubs } })
  wrapper = panel
  await click(panel.element, 'checklists.create')
  change(dialog('checklists.create').querySelector('input')!, 'Отменённый черновик')
  await click(dialog('checklists.create'), 'common.cancel')
  expect(draft.value).toEqual({ entries: ['Свой пункт'], templateIds: [] })
  expect(document.querySelector('[aria-label="checklists.create"]')).toBeNull()

  await click(panel.element, 'checklists.create')
  const editor = dialog('checklists.create')
  const name = editor.querySelector('input')!
  expect(name.value).toBe('')
  change(name, 'Новый шаблон')
  await click(editor, 'apartmentTypes.addChecklistItem')
  const item = editor.querySelectorAll('input')[1]!
  change(item, 'Протереть стол')
  editor.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await flushPromises()

  expect(parentSubmit).not.toHaveBeenCalled()
  expect(dialog('checklists.choose').textContent).toContain('Протереть стол')
  expect(draft.value).toEqual({ entries: ['Свой пункт'], templateIds: [] })
  await click(dialog('checklists.choose'), 'common.cancel')
  expect(draft.value).toEqual({ entries: ['Свой пункт'], templateIds: [] })
  await click(panel.element, 'checklists.choose')
  await choose(createdId)
  await click(dialog('checklists.choose'), 'checklists.replace')
  expect(draft.value).toEqual({ entries: [], templateIds: [createdId] })
  expect(panel.get('summary').text()).toBe('Новый шаблон')
  await panel.get('[aria-label^="checklists.detach"]').trigger('click')
  expect(draft.value).toEqual({ entries: [], templateIds: [] })
})

it('appends grouped items without clearing earlier marks and replaces them only on request', async () => {
  fakeLibrary()
  const items = ref<ChecklistItem[]>([{ label: 'Стол', checked: true, group: 'Кухня' }])
  const Host = defineComponent({
    components: { WorkChecklistField },
    setup: () => ({ items }),
    template: '<WorkChecklistField v-model="items" />'
  })
  const panel = mount(Host, { attachTo: document.body, global: { stubs } })
  wrapper = panel
  await click(panel.element, 'checklists.choose')
  await choose(saved.id)
  await click(dialog('checklists.choose'), 'checklists.append')
  expect(items.value).toEqual([
    { label: 'Стол', checked: true, group: 'Кухня' },
    { label: 'Пол', checked: false, group: 'Кухня', groupStart: true }
  ])
  expect(panel.findAll('h5').map(heading => heading.text())).toEqual(['Кухня', 'Кухня'])

  await click(panel.element, 'checklists.choose')
  await choose(saved.id)
  await click(dialog('checklists.choose'), 'checklists.replace')
  expect(items.value).toEqual([{ label: 'Пол', checked: false, group: 'Кухня' }])
})

it('restores inherited items in the cleaning form and submits a request to use the server standard', async () => {
  fakeLibrary()
  const apartment = {
    id: '33333333-3333-4333-8333-333333333333', name: 'Studio', hotel: { id: 'hotel', name: 'Hotel' },
    status: 'active', building: '', locationDetails: '', managers: [], automaticLinenCollection: false,
    type: { defaultChecklist: ['Из типа'], cleanerPoolEur: 0, laundryEur: 0, serviceEur: 0, ownerTotalEur: 0 },
    additionalChecklist: ['Из апартамента']
  } satisfies Apartment
  const editing = {
    id: 'cleaning', status: 'assigned', apartmentId: apartment.id, scheduledOn: '2099-01-01', stayId: null,
    assignmentComment: '', isUrgent: false, urgencyOverride: null, tariffSnapshot: {},
    checklist: [{ label: 'Вручную', checked: false }], checklistCustomized: true, assignments: [],
    apartment: { name: apartment.name, managers: [], instructions: '', hotel: { name: 'Hotel', address: '', latitude: '', longitude: '' } },
    linenCollected: false, hasProblem: false, problemDescription: '', problems: []
  } satisfies Cleaning
  const panel = mount(CleaningFormSlideover, {
    attachTo: document.body,
    global: { stubs },
    props: { open: true, apartments: [apartment], stays: [], team: [], editingCleaning: editing }
  })
  wrapper = panel
  const modal = dialog('work.editCleaning')
  const tariffDetails = modal.querySelector<HTMLElement>('#cleaning-tariff-details')!
  expect(tariffDetails.hidden).toBe(true)
  await click(modal, 'common.show')
  expect(tariffDetails.hidden).toBe(false)
  await click(modal, 'common.hide')
  expect(tariffDetails.hidden).toBe(true)
  await click(modal, 'checklists.restore')
  expect(Array.from(modal.querySelectorAll('input')).map(item => item.value)).toEqual(expect.arrayContaining(['Из типа', 'Из апартамента']))
  modal.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await flushPromises()
  expect(panel.emitted('submit')?.[0]?.[0]).toMatchObject({ checklistCustomized: false, checklist: undefined })
})
