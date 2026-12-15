// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { appearanceSchema, defaultAppearance, type Appearance } from '../shared/contracts/appearance'
import { appearanceKey, contrast, createAppearance, fixContrast, palettes, readable, textIssues } from '../src/shared/appearance'
import { AppearancePanel } from '../src/features/change-appearance'
import ru from '../i18n/locales/ru.json'

afterEach(() => vi.unstubAllGlobals())

it('validates color and size boundaries and ensures readable presets', () => {
  for (const preset of Object.values(palettes)) {
    expect(appearanceSchema.parse(preset)).toEqual(preset)
    expect(textIssues(preset)).toEqual([])
  }
  expect(appearanceSchema.parse({ ...palettes.ocean, weekend: '#f5f3fb' })).toEqual(palettes.ocean)
  for (const bad of [{ surface: 'url(x)' }, { ink: '#abc' }, { scale: 85 }, { scale: 91 }, { scale: 130 }, { userId: 'other' }]) {
    expect(appearanceSchema.safeParse({ ...defaultAppearance, ...bad }).success).toBe(false)
  }
  for (const bg of ['#000000', '#ffffff', '#757575', '#777777', '#ff0000']) {
    expect(contrast(bg, readable(bg))).toBeGreaterThanOrEqual(4.5)
    expect(textIssues(fixContrast({ ...defaultAppearance, canvas: bg, ink: bg }))).toEqual([])
  }
})

it('discards old account responses on sign-out, switch and re-login', async () => {
  const identity = ref('one')
  let resolveFirst!: (a: Appearance) => void
  const request = vi.fn().mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve }))
    .mockResolvedValueOnce(palettes.ocean).mockResolvedValueOnce(palettes.lavender)
  vi.stubGlobal('$fetch', request)
  const scope = effectScope()
  const model = scope.run(() => createAppearance(identity))!
  identity.value = 'two'
  await flushPromises()
  resolveFirst(palettes.graphite)
  await flushPromises()
  expect(model.current.value).toEqual(palettes.ocean)
  identity.value = ''
  expect(model.current.value).toEqual(defaultAppearance)
  identity.value = 'one'
  await flushPromises()
  expect(model.current.value).toEqual(palettes.lavender)
  scope.stop()
})

it.each([false, true])('previews, cancels, validates HEX and retries a failed reset (compact=%s)', async compact => {
  const request = vi.fn().mockResolvedValueOnce(palettes.ocean).mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(defaultAppearance)
  let rejectLoad!: (reason: Error) => void
  const firstLoad = new Promise<never>((_, reject) => { rejectLoad = reject })
  const fetchAppearance = compact ? vi.fn().mockReturnValueOnce(firstLoad).mockImplementation(request) : request
  vi.stubGlobal('$fetch', fetchAppearance)
  const scope = effectScope()
  const model = scope.run(() => createAppearance(ref('user')))!
  await flushPromises()
  const wrapper = mount(AppearancePanel, {
    props: { compact },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'ru', messages: { ru } })],
      provide: { [appearanceKey as symbol]: model },
      stubs: {
        UButton: { template: '<button><slot /></button>' }, UIcon: true,
        UInput: { props: ['modelValue'], template: '<input type="text" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)">' },
        USlideover: { props: ['open'], template: '<div v-if="open"><slot name="body"/><slot name="footer"/></div>' }
      }
    }
  })
  const button = (text: string) => wrapper.findAll('button').find(el => el.text() === text)!
  const trigger = () => compact ? wrapper.get('button[aria-haspopup="dialog"]') : button(ru.appearance.configure)
  if (compact) expect(trigger().attributes('aria-label')).toBe(ru.appearance.title)
  await trigger().trigger('click')
  if (compact) {
    expect(wrapper.find('[role=status]').exists()).toBe(true)
    expect(button(ru.common.save)).toBeUndefined()
    rejectLoad(new Error('Offline'))
    await flushPromises()
    expect(wrapper.find('[role=alert]').exists()).toBe(true)
    await button(ru.appearance.retry).trigger('click')
    await flushPromises()
    expect(wrapper.find('[role=status]').exists()).toBe(false)
  }
  await button(ru.appearance.lavender).trigger('click')
  await button(ru.common.cancel).trigger('click')
  expect(model.current.value).toEqual(palettes.ocean)
  expect(request).toHaveBeenCalledTimes(1)
  await trigger().trigger('click')
  await wrapper.get('button[aria-expanded]').trigger('click')
  await wrapper.get('input[type=text]').setValue('#123')
  expect(button(ru.common.save).element.disabled).toBe(true)
  await button(ru.appearance.reset).trigger('click')
  await button(ru.common.save).trigger('click')
  await flushPromises()
  expect(wrapper.get('[role=alert]').text()).toBe(ru.appearance.error)
  expect(model.current.value).toEqual(palettes.ocean)
  await button(ru.common.save).trigger('click')
  await flushPromises()
  expect(request).toHaveBeenLastCalledWith('/api/users/me/appearance', { method: 'PATCH', body: defaultAppearance })
  expect(model.current.value).toEqual(defaultAppearance)
  wrapper.unmount()
  scope.stop()
})
