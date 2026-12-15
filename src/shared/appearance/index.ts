import { shallowRef, ref, watch, type InjectionKey, type Ref } from 'vue'
import { defaultAppearance, type Appearance } from '@contracts/appearance'
export { appearanceStyle, contrast, fixContrast, palettes, readable, textIssues } from './colors'

export const appearanceKey: InjectionKey<ReturnType<typeof createAppearance>> = Symbol('appearance')

export function createAppearance(identity: Ref<string>) {
  const current = shallowRef(defaultAppearance)
  const status = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
  let revision = 0
  async function load() {
    const request = ++revision
    current.value = defaultAppearance
    if (!identity.value) {
      status.value = 'idle'
      return
    }
    status.value = 'loading'
    try {
      const result = await $fetch<Appearance>('/api/users/me/appearance')
      if (revision !== request) return
      current.value = result
      status.value = 'ready'
    } catch {
      if (revision === request) status.value = 'error'
    }
  }
  async function save(body: Appearance) {
    if (status.value !== 'ready') throw new Error('Appearance unavailable')
    const request = revision
    const result = await $fetch<Appearance>('/api/users/me/appearance', { method: 'PATCH', body })
    if (revision === request) current.value = result
  }
  watch(identity, load, { immediate: true, flush: 'sync' })
  return { current, status, load, save }
}
