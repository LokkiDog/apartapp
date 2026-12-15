import { defaultAppearance, type Appearance } from '@contracts/appearance'

export const palettes = {
  standard: defaultAppearance,
  graphite: { ...defaultAppearance, canvas: '#f1f2f4', primary: '#414956', ink: '#22262e', muted: '#58616d', today: '#d8dde5', arrival: '#d2ebe3', staying: '#e0e6ef', departure: '#f5d9dc' },
  ocean: { ...defaultAppearance, canvas: '#edf6fc', primary: '#006c96', ink: '#102e49', muted: '#496780', today: '#b7e4ff', arrival: '#caf3ec', staying: '#d4eaff', departure: '#ffe2ca' },
  lavender: { ...defaultAppearance, canvas: '#f5f2fb', primary: '#7145ad', ink: '#302144', muted: '#6e5d7f', today: '#ded1ff', arrival: '#d8f2ec', staying: '#e7dfff', departure: '#ffdaee' },
  sand: { ...defaultAppearance, canvas: '#faf3e8', surface: '#fffdf8', primary: '#915128', ink: '#3b2a1d', muted: '#74614d', today: '#f8daa8', arrival: '#dfefc9', staying: '#ffedc9', departure: '#ffdace' }
}

function luminance(hex: string) {
  return [0.2126, 0.7152, 0.0722].reduce((total, weight, i) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255
    return total + weight * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  }, 0)
}

export function contrast(a: string, b: string) {
  const x = luminance(a), y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

export function readable(bg: string, preferred?: string) {
  if (preferred && contrast(bg, preferred) >= 4.5) return preferred
  return contrast(bg, '#ffffff') >= 4.5 ? '#ffffff' : '#000000'
}

export function textIssues(a: Appearance) {
  return (['ink', 'muted'] as const).filter(key =>
    [a.canvas, a.surface].some(bg => contrast(a[key], bg) < 4.5))
}

export function fixContrast(a: Appearance) {
  const fixed = { ...a }
  for (const key of textIssues(a)) {
    fixed[key] = readable(a.surface)
    if (contrast(fixed[key], a.canvas) < 4.5) fixed.canvas = a.surface
  }
  return fixed
}

export function appearanceStyle(a: Appearance) {
  const mix = (color: string, ratio: number, base = a.surface) => `color-mix(in srgb, ${color} ${ratio}%, ${base})`
  const primaryText = contrast(a.primary, a.surface) >= 4.5 ? a.primary : a.ink
  const vars: Record<string, string> = {
    '--color-primary-text': primaryText,
    '--color-canvas': a.canvas, '--color-surface': a.surface, '--color-ink': a.ink, '--color-muted': a.muted,
    '--color-primary': a.primary, '--color-primary-ink': readable(a.primary),
    '--color-primary-strong': mix(primaryText, 84, a.ink),
    '--color-primary-hover': mix(a.primary, 84, readable(a.primary) === '#ffffff' ? '#000000' : '#ffffff'),
    '--color-primary-soft': mix(a.primary, 10), '--color-line': mix(a.ink, 11),
    '--color-surface-muted': mix(a.ink, 4), '--ui-primary': a.primary,
    '--appearance-size': a.scale + '%'
  }
  for (const key of ['arrival', 'staying', 'departure', 'today'] as const) {
    vars[`--calendar-${key}-bg`] = a[key]
    vars[`--calendar-${key}-ink`] = readable(a[key], a.ink)
  }
  return vars
}
