import { z } from 'zod'
import { contactPhoneSchema, socialContactsSchema } from './public-site'
export const emailSchema = z.string().trim().toLowerCase().email().max(254)
export const registrationModeSchema = z.enum(['self_service', 'superuser_only'])
export const timezoneSchema = z.string().max(100).refine(value => {
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true } catch { return false }
}, 'Неверный часовой пояс')
export const clientInputSchema = z.object({
  name: z.string().trim().min(2).max(200), timezone: timezoneSchema.default('Europe/Sofia'),
  administratorName: z.string().trim().min(2).max(200), email: emailSchema
})
export const clientUpdateSchema = z.object({
  guestsEnabled: z.boolean().optional(),
  aiAgentsEnabled: z.boolean().optional(),
  messagingEnabled: z.boolean().optional(),
  automaticLinenCollectionEnabled: z.boolean().optional(),
  vikaEnabled: z.boolean().optional(),
  name: z.string().trim().min(2).max(200).optional(), timezone: timezoneSchema.optional(), status: z.enum(['active', 'blocked']).optional()
}).strict()
export const registrationInputSchema = z.object({
  companyName: z.string().trim().min(2).max(200), name: z.string().trim().min(2).max(200),
  email: emailSchema, password: z.string().min(8).max(200)
})
export const administratorInputSchema = z.object({ name: z.string().trim().min(2).max(200), email: emailSchema })
export const confirmationSchema = z.object({ token: z.string().min(20).max(200) })
export type RegistrationMode = z.infer<typeof registrationModeSchema>
export type ClientModule = 'messagingEnabled' | 'guestsEnabled' | 'aiAgentsEnabled' | 'automaticLinenCollectionEnabled' | 'vikaEnabled'
export interface PlatformClient {
  guestsEnabled: boolean;
  aiAgentsEnabled: boolean;
  messagingEnabled: boolean;
  automaticLinenCollectionEnabled: boolean;
  vikaEnabled: boolean;
  id: string; name: string; timezone: string; status: 'active' | 'blocked'; createdAt: string;
  administrators: Array<{ id: string; name: string; email: string; status: string; isSuperuser: boolean }>;
  invitationSent?: boolean
}

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8).max(200)
}).strict()

const profilePhoneSchema = contactPhoneSchema.refine(
  value => !value.startsWith('+7') || value.replace(/\D/g, '').length === 11,
  'Неверный номер телефона'
)
export const profileUpdateSchema = z.object({
  name: administratorInputSchema.shape.name, phone: profilePhoneSchema.optional(), socials: socialContactsSchema.optional()
}).strict()

export interface AccountPasskey {
  id: string
  name: string
  createdAt: string
  lastUsedAt: string | null
}

export interface RegistrationSettings { registrationMode: RegistrationMode }
