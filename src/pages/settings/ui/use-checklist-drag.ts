import { onBeforeUnmount, shallowRef } from 'vue'

type DragTarget = { row: HTMLElement; before: boolean; index: number }
type DragGesture = {
  handle: HTMLElement
  row: HTMLElement
  list: HTMLElement
  scrollContainer: HTMLElement | null
  pointerId: number
  startX: number
  startY: number
  label: string
  move: (from: number, to: number) => void
}

function scrollContainerFor(element: HTMLElement) {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent
  }
  return null
}

export function useChecklistDrag() {
  const preview = shallowRef<{ label: string; x: number; y: number } | null>(null)
  const target = shallowRef<DragTarget | null>(null)
  const source = shallowRef<HTMLElement | null>(null)
  let gesture: DragGesture | null = null
  let frame = 0

  function measure(active: DragGesture, x: number, y: number) {
    const bounds = active.list.getBoundingClientRect()
    const viewport = active.scrollContainer?.getBoundingClientRect()
    if (x < bounds.left || x > bounds.right || y < Math.max(bounds.top, viewport?.top ?? 0)
      || y > Math.min(bounds.bottom, viewport?.bottom ?? window.innerHeight)) return null

    const rows = Array.from(active.list.children).filter((child): child is HTMLElement =>
      child instanceof HTMLElement && child.hasAttribute('data-checklist-row')
    )
    const from = rows.indexOf(active.row)
    if (from < 0) return null

    const before = rows.findIndex(row => {
      const rect = row.getBoundingClientRect()
      return y < rect.top + rect.height / 2
    })
    const slot = before < 0 ? rows.length : before
    const index = slot > from ? slot - 1 : slot
    if (index === from) return null

    const row = rows[before < 0 ? rows.length - 1 : before]
    return row ? { row, before: before >= 0, index } : null
  }

  function updateTarget(active: DragGesture) {
    if (!preview.value) return
    const next = measure(active, preview.value.x, preview.value.y)
    if (target.value?.row !== next?.row || target.value?.before !== next?.before || target.value?.index !== next?.index) target.value = next
  }

  function scrollFrame() {
    const active = gesture
    const point = preview.value
    if (!active || !point) return
    const container = active.scrollContainer
    if (container) {
      const { x, y } = point
      const rect = container.getBoundingClientRect()
      const edge = 48
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
        if (y < rect.top + edge) container.scrollTop -= Math.ceil((rect.top + edge - y) / 4)
        else if (y > rect.bottom - edge) container.scrollTop += Math.ceil((y - rect.bottom + edge) / 4)
      }
      updateTarget(active)
    }
    frame = requestAnimationFrame(scrollFrame)
  }

  function movePointer(event: PointerEvent) {
    const active = gesture
    if (!active || event.pointerId !== active.pointerId) return
    const { clientX: x, clientY: y } = event
    if (!preview.value && Math.hypot(x - active.startX, y - active.startY) < 6) return
    event.preventDefault()
    if (!preview.value) {
      source.value = active.row
      frame = requestAnimationFrame(scrollFrame)
    }
    preview.value = { x, y, label: active.label }
    updateTarget(active)
  }

  function cancel() {
    const active = gesture
    if (!active) return
    gesture = null
    cancelAnimationFrame(frame)
    preview.value = target.value = source.value = null
    active.handle.removeEventListener('pointermove', movePointer)
    active.handle.removeEventListener('pointerup', finish)
    active.handle.removeEventListener('pointercancel', cancel)
    active.handle.removeEventListener('lostpointercapture', cancel)
    window.removeEventListener('keydown', cancelOnEscape, true)
    window.removeEventListener('blur', cancel)
    if (active.handle.hasPointerCapture(active.pointerId)) active.handle.releasePointerCapture(active.pointerId)
  }

  function finish(event: PointerEvent) {
    const active = gesture
    if (!active || event.pointerId !== active.pointerId) return
    const destination = preview.value && measure(active, event.clientX, event.clientY)
    const from = Array.from(active.list.children).filter(child => child.hasAttribute('data-checklist-row')).indexOf(active.row)
    cancel()
    if (destination && from >= 0) active.move(from, destination.index)
  }

  function cancelOnEscape(event: KeyboardEvent) {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopImmediatePropagation()
    cancel()
  }

  function start(event: PointerEvent, label: string, move: DragGesture['move']) {
    if (gesture || !event.isPrimary || event.button !== 0 || !(event.currentTarget instanceof HTMLElement)) return
    const handle = event.currentTarget
    const row = handle.closest<HTMLElement>('[data-checklist-row]')
    const list = row?.parentElement
    if (!row || !list?.hasAttribute('data-checklist-list')) return

    gesture = { handle, row, list, scrollContainer: scrollContainerFor(list), pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, label, move }
    handle.setPointerCapture(event.pointerId)
    handle.addEventListener('pointermove', movePointer)
    handle.addEventListener('pointerup', finish)
    handle.addEventListener('pointercancel', cancel)
    handle.addEventListener('lostpointercapture', cancel)
    window.addEventListener('keydown', cancelOnEscape, true)
    window.addEventListener('blur', cancel)
  }

  onBeforeUnmount(cancel)
  return { preview, source, target, start, cancel }
}
