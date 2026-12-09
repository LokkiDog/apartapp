// @vitest-environment happy-dom

import { mount } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { expect, it } from 'vitest'
import type { GuestSummary } from '../shared/contracts/guests'
import ru from '../i18n/locales/ru.json'
import StayGuestSelection from '../src/pages/calendar/StayGuestSelection.vue'

const maria = { id: 'maria', name: 'Мария Иванова', email: 'maria@example.com', phone: '', whatsapp: '' }
const anna = { id: 'anna', name: 'Анна Петрова', email: '', phone: '+359888123456', whatsapp: '' }

const GuestForm = defineComponent({
  props: { open: Boolean },
  emits: ['saved', 'update:open', 'chooseExisting'],
  setup: () => ({ maria }),
  template: `
    <div v-if="open" role="dialog" aria-label="Карточка гостя">
      <button @click="$emit('update:open', false); $emit('saved', maria)">Сохранить и выбрать</button>
      <button @click="$emit('update:open', false); $emit('chooseExisting')">Найти существующего гостя</button>
    </div>`
})

const GuestDirectoryPicker = defineComponent({
  props: { open: Boolean },
  emits: ['saved', 'update:open'],
  setup: () => ({ anna }),
  template: `
    <div v-if="open" role="dialog" aria-label="База гостей">
      <button @click="$emit('update:open', false); $emit('saved', anna)">Выбрать Анну</button>
      <button @click="$emit('update:open', false)">Отмена</button>
    </div>`
})

function renderSelection() {
  const draftGuest = ref<GuestSummary | null>(null)
  const dialog = ref<'create' | 'choose' | null>(null)
  const wrapper = mount({
    components: { StayGuestSelection },
    setup: () => ({ draftGuest, dialog }),
    template: '<StayGuestSelection v-model="draftGuest" v-model:dialog="dialog" scope="test" :disabled="false" />'
  }, {
    global: {
      plugins: [createI18n({ legacy: false, locale: 'ru', messages: { ru } })],
      stubs: { GuestForm, GuestDirectoryPicker, UIcon: true, UButton: { template: '<button><slot /></button>' } }
    }
  })
  async function click(label: string) {
    const button = wrapper.findAll('button').find(element => element.text() === label)
    if (!button) throw new Error(`Missing action: ${label}`)
    await button.trigger('click')
  }
  return { wrapper, draftGuest, click }
}

it('selects the saved guest, keeps the choice on cancel, and lets the operator replace or clear it', async () => {
  const { wrapper, draftGuest, click } = renderSelection()
  try {
    expect(wrapper.find('input').exists()).toBe(false)
    await click(ru.guests.add)
    await click(ru.guests.saveAndChoose)
    expect(draftGuest.value?.id).toBe(maria.id)
    expect(wrapper.text()).toContain(maria.email)
    await click(ru.guests.replace)
    await click('Отмена')
    expect(draftGuest.value?.id).toBe(maria.id)
    await click(ru.guests.replace)
    await click('Выбрать Анну')
    expect(draftGuest.value?.id).toBe(anna.id)
    expect(wrapper.text()).toContain(anna.phone)
    await click(ru.guests.removeFromStay)
    expect(draftGuest.value).toBeNull()
    expect(wrapper.text()).toContain(ru.guests.chooseFromDirectory)
  } finally {
    wrapper.unmount()
  }
})

it('opens the directory from the create dialog and accepts its selection without opening another form', async () => {
  const { wrapper, draftGuest, click } = renderSelection()
  try {
    await click(ru.guests.add)
    await click('Найти существующего гостя')
    expect(wrapper.find('[aria-label="Карточка гостя"]').exists()).toBe(false)
    await click('Выбрать Анну')
    expect(draftGuest.value?.id).toBe(anna.id)
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})
