import { z } from 'zod'

export const colorSchema = z.string().regex(/^#[0-9a-f]{6}$/i)
export const appearanceSchema = z.object({
  canvas: colorSchema, surface: colorSchema, primary: colorSchema,
  ink: colorSchema, muted: colorSchema,
  arrival: colorSchema, staying: colorSchema, departure: colorSchema,
  today: colorSchema,
  weekend: colorSchema.optional(),
  scale: z.number().int().min(90).max(125).multipleOf(5)
}).strict().transform(({ weekend: _weekend, ...appearance }) => appearance)

export type Appearance = z.infer<typeof appearanceSchema>
export type AppearanceColor = Exclude<keyof Appearance, 'scale'>
export const defaultAppearance: Appearance = {
  canvas: '#f4f7f5', surface: '#ffffff', primary: '#23705b',
  ink: '#173326', muted: '#576f65',
  arrival: '#e4f4e8', staying: '#eef3f8', departure: '#fff0f1',
  today: '#c9ebdf', scale: 100
}
