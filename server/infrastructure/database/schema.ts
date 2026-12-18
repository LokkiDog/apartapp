import type { TaskExpense } from '@contracts/expense'
import type { NameTranslations } from '../../../shared/utils/localized-name'
import type { ChecklistConfiguration, ChecklistItem, ChecklistTemplateEntry } from '@contracts/crm'
import { currencies, defaultCurrency } from '@contracts/currency'
import { relations, sql } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid
} from 'drizzle-orm/pg-core'

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
}

export const userRoleEnum = pgEnum('user_role', ['administrator', 'manager', 'cleaner', 'specialist'])
export const appLocaleEnum = pgEnum('app_locale', ['ru', 'en', 'he'])
export const appCurrencyEnum = pgEnum('app_currency', currencies)
export const userStatusEnum = pgEnum('user_status', ['invited', 'active', 'blocked', 'archived'])
export const hotelStatusEnum = pgEnum('hotel_status', ['active', 'archived'])
export const apartmentStatusEnum = pgEnum('apartment_status', ['active', 'inactive', 'archived'])
export const cleaningStatusEnum = pgEnum('cleaning_status', ['unassigned', 'assigned', 'in_progress', 'completed', 'canceled'])
export const taskStatusEnum = pgEnum('task_status', ['open', 'in_progress', 'resolved', 'completed', 'canceled'])
export const taskCategoryEnum = pgEnum('task_category', ['general', 'cash'])
export const taskPriorityEnum = pgEnum('task_priority', ['low', 'normal', 'high', 'urgent'])
export const inventoryMovementEnum = pgEnum('inventory_movement', ['replenishment', 'usage', 'adjustment_in', 'adjustment_out'])
export const financialEntryTypeEnum = pgEnum('financial_entry_type', ['cleaning_charge', 'inventory_charge', 'task_charge', 'guest_service_charge', 'compensation', 'manual_expense', 'cash_receipt'])
export const visibilityEnum = pgEnum('entry_visibility', ['administrator', 'manager'])
export const notificationTypeEnum = pgEnum('notification_type', ['stay_changed', 'stay_conflict', 'work_assigned', 'work_rescheduled', 'work_canceled', 'problem', 'manager_expense_report_published', 'cleaning_changed', 'task_resolved', 'task_returned', 'manual', 'guest_message'])
export const staySourceEnum = pgEnum('stay_source', ['manual', 'ical'])
export const stayStateEnum = pgEnum('stay_state', ['active', 'canceled', 'superseded', 'hidden'])
export const managerExpenseCategoryEnum = pgEnum('manager_expense_category', ['cleaning', 'inventory', 'task', 'other'])
export const authTokenTypeEnum = pgEnum('auth_token_type', ['invitation', 'password_reset'])

export const organizations = pgTable('organizations', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  guestsEnabled: boolean('guests_enabled').notNull().default(false),
  aiAgentsEnabled: boolean('ai_agents_enabled').notNull().default(false),
  messagingEnabled: boolean('messaging_enabled').notNull().default(false),
  automaticLinenCollectionEnabled: boolean('automatic_linen_collection_enabled').notNull().default(true),
  vikaEnabled: boolean('vika_enabled').notNull().default(false),
  messagingAutomation: jsonb('messaging_automation').$type<import('../../../shared/contracts/messaging-automation').MessagingAutomation>(),
  messagingEnabledSince: timestamp('messaging_enabled_since', { withTimezone: true }),
  status: text('status').$type<'active' | 'blocked'>().notNull().default('active'),
  timezone: text('timezone').notNull().default('Europe/Sofia'),
  ...timestamps
})

export const users = pgTable('users', {
  lastSeenReleaseVersion: text('last_seen_release_version'),
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  email: text('email').notNull(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  phone: text('phone').notNull().default(''),
  socials: jsonb('socials').$type<import('../../../shared/contracts/public-site').SocialContact[]>().notNull().default(sql`'[]'::jsonb`),
  profilePhotoKey: text('profile_photo_key'),
  publicBio: jsonb('public_bio').$type<import('../../../shared/contracts/public-site').PublicBio>().notNull().default(sql`'{"ru":"","en":"","he":"","bg":""}'::jsonb`),
  locale: appLocaleEnum('locale').notNull().default('ru'),
  appearance: jsonb('appearance').$type<import('@contracts/appearance').Appearance>(),
  currency: appCurrencyEnum('currency').notNull().default(defaultCurrency),
  roles: userRoleEnum('roles').array().notNull().default(sql`ARRAY['manager']::user_role[]`),
  status: userStatusEnum('status').notNull().default('invited'),
  isSuperuser: boolean('is_superuser').notNull().default(false),
  isVika: boolean('is_vika').notNull().default(false),
  expensesEnabled: boolean('expenses_enabled').notNull().default(false),
  expenseApartmentIds: uuid('expense_apartment_ids').array(),
  ...timestamps
}, table => [
  uniqueIndex('users_email_unique').on(sql`lower(trim(${table.email}))`),
  uniqueIndex('users_one_vika_per_organization_unique').on(table.organizationId).where(sql`${table.isVika}`)
])

export const publicSites = pgTable('public_sites', {
  organizationId: uuid('organization_id').primaryKey().references(() => organizations.id, { onDelete: 'cascade' }),
  websiteUrl: text('website_url'),
  slug: text('slug'),
  addressLocked: boolean('address_locked').notNull().default(false),
  title: text('title').notNull().default(''),
  description: text('description').notNull().default(''),
  accent: text('accent').$type<import('../../../shared/contracts/public-site').PublicSiteColor>().notNull().default('gold'),
  template: text('template').$type<import('../../../shared/contracts/public-site').PublicSiteTemplate>().notNull().default('classic'),
  heroPhotoKey: text('hero_photo_key'),
  footerPhotoKey: text('footer_photo_key'),
  enabled: boolean('enabled').notNull().default(false),
  hostUserId: uuid('host_user_id').references(() => users.id, { onDelete: 'set null' }),
  hostDescription: jsonb('host_description').$type<import('../../../shared/contracts/public-site').PublicBio>().notNull().default(sql`'{"ru":"","en":"","he":"","bg":""}'::jsonb`),
  contactKinds: jsonb('contact_kinds').$type<import('../../../shared/contracts/public-site').PublicContactKind[]>().notNull().default(sql`'[]'::jsonb`),
  ...timestamps
}, table => [uniqueIndex('public_sites_url_unique').on(table.websiteUrl)])

export const pendingEmailChanges = pgTable('pending_email_changes', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  sessionId: uuid('session_id').notNull(),
  email: text('email').notNull(),
  codeHash: text('code_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
  attempts: integer('attempts').notNull().default(0)
})

export const passkeys = pgTable('passkeys', {
  id: text('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  publicKey: text('public_key').notNull(),
  counter: numeric('counter', { precision: 20, scale: 0, mode: 'number' }).notNull().default(0),
  transports: jsonb('transports').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true })
}, table => [index('passkeys_user_idx').on(table.userId)])

export const passkeyChallenges = pgTable('passkey_challenges', {
  id: uuid('id').primaryKey().defaultRandom(),
  purpose: text('purpose').$type<'register' | 'authenticate'>().notNull(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  browserHash: text('browser_hash').notNull(),
  challenge: text('challenge').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
}, table => [index('passkey_challenges_expiry_idx').on(table.expiresAt)])

export const hotels = pgTable('hotels', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  name: text('name').notNull(),
  address: text('address').notNull(),
  addressAttribution: text('address_attribution'),
  latitude: numeric('latitude', { precision: 9, scale: 6 }).notNull(),
  longitude: numeric('longitude', { precision: 9, scale: 6 }).notNull(),
  status: hotelStatusEnum('status').notNull().default('active'),
  ...timestamps
}, table => [
  check('hotel_latitude_range', sql`${table.latitude} >= -90 AND ${table.latitude} <= 90`),
  check('hotel_longitude_range', sql`${table.longitude} >= -180 AND ${table.longitude} <= 180`)
])

export const checklistTemplates = pgTable('checklist_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  name: text('name').notNull(),
  entries: jsonb('entries').$type<ChecklistTemplateEntry[]>().notNull(),
  ...timestamps
}, table => [index('checklist_templates_organization_idx').on(table.organizationId)])

export const apartmentTypes = pgTable('apartment_types', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  name: text('name').notNull(),
  ownerTotalEur: numeric('owner_total_eur', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  cleanerPoolEur: numeric('cleaner_pool_eur', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  laundryEur: numeric('laundry_eur', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  serviceEur: numeric('service_eur', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  defaultLinenGuestCount: integer('default_linen_guest_count').notNull().default(2),
  defaultChecklist: jsonb('default_checklist').$type<ChecklistTemplateEntry[]>().notNull().default(sql`'[]'::jsonb`),
  checklistConfiguration: jsonb('checklist_configuration').$type<ChecklistConfiguration>(),
  ...timestamps
}, table => [
  check('apartment_type_tariff_nonnegative', sql`${table.ownerTotalEur} >= 0 AND ${table.cleanerPoolEur} >= 0 AND ${table.laundryEur} >= 0 AND ${table.serviceEur} >= 0`),
  check('apartment_type_default_linen_guest_count', sql`${table.defaultLinenGuestCount} >= 1 AND ${table.defaultLinenGuestCount} <= 50`),
  check('apartment_type_tariff_total', sql`${table.ownerTotalEur} = ${table.cleanerPoolEur} + ${table.laundryEur} + ${table.serviceEur}`)
])

export const apartments = pgTable('apartments', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  hotelId: uuid('hotel_id').notNull().references(() => hotels.id),
  apartmentTypeId: uuid('apartment_type_id').notNull().references(() => apartmentTypes.id),
  name: text('name').notNull(),
  building: text('building').notNull().default(''),
  locationDetails: text('location_details').notNull().default(''),
  capacity: integer('capacity').notNull(),
  rooms: integer('rooms').notNull(),
  checkInTime: text('check_in_time').notNull(),
  checkOutTime: text('check_out_time').notNull(),
  instructions: text('instructions').notNull().default(''),
  automaticLinenCollection: boolean('automatic_linen_collection').notNull().default(false),
  additionalChecklist: jsonb('additional_checklist').$type<ChecklistTemplateEntry[]>().notNull().default(sql`'[]'::jsonb`),
  checklistConfiguration: jsonb('checklist_configuration').$type<ChecklistConfiguration>(),
  status: apartmentStatusEnum('status').notNull().default('active'),
  tariffOverride: jsonb('tariff_override').$type<CleaningTariff | null>(),
  ...timestamps
})

export const apartmentManagers = pgTable('apartment_managers', {
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  apartmentId: uuid('apartment_id').notNull().references(() => apartments.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
}, table => [
  primaryKey({ columns: [table.apartmentId, table.userId] }),
  index('apartment_managers_organization_user_idx').on(table.organizationId, table.userId),
  index('apartment_managers_organization_apartment_idx').on(table.organizationId, table.apartmentId)
])

export const geoapifyDailyUsage = pgTable('geoapify_daily_usage', {
  day: date('day').primaryKey(),
  requests: integer('requests').notNull(),
  lastRequestAt: timestamp('last_request_at', { withTimezone: true }).notNull()
}, table => [check('geoapify_daily_usage_requests_check', sql`${table.requests} > 0`)])

// Shared platform billing usage: no tenant content or organization-specific data.
export const translationMonthlyUsage = pgTable('translation_monthly_usage', {
  month: text('month').primaryKey(),
  characters: integer('characters').notNull().default(0)
}, table => [
  check('translation_monthly_usage_month_format', sql`${table.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  check('translation_monthly_usage_nonnegative', sql`${table.characters} >= 0`)
])

export const specialServices = pgTable('special_services', {
  nameTranslations: jsonb('name_translations').$type<NameTranslations>().notNull().default({}),
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  name: text('name').notNull(),
  iconName: text('icon_name').notNull().default('i-lucide-concierge-bell'),
  priceEur: numeric('price_eur', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  managerSharePercent: integer('manager_share_percent').notNull(),
  active: boolean('active').notNull().default(true),
  ...timestamps
}, table => [check('special_service_price_nonnegative', sql`${table.priceEur} >= 0`)])

export const guests = pgTable('guests', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  name: text('name').notNull().default(''),
  phone: text('phone').notNull().default(''),
  phoneKey: text('phone_key'),
  email: text('email').notNull().default(''),
  emailKey: text('email_key'),
  whatsapp: text('whatsapp').notNull().default(''),
  additionalPhones: text('additional_phones').array().notNull().default(sql`ARRAY[]::text[]`),
  additionalEmails: text('additional_emails').array().notNull().default(sql`ARRAY[]::text[]`),
  additionalWhatsapps: text('additional_whatsapps').array().notNull().default(sql`ARRAY[]::text[]`),
  notes: text('notes').notNull().default(''),
  ...timestamps
}, table => [
  index('guests_org_name_idx').on(table.organizationId, table.name, table.id),
  uniqueIndex('guests_org_phone_idx').on(table.organizationId, table.phoneKey),
  uniqueIndex('guests_org_email_idx').on(table.organizationId, table.emailKey),
])

export const stays = pgTable('stays', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  apartmentId: uuid('apartment_id').notNull().references(() => apartments.id),
  checkInOn: date('check_in_on').notNull(),
  checkOutOn: date('check_out_on').notNull(),
  adultCount: integer('adult_count'),
  childCount: integer('child_count'),
  specialRequests: text('special_requests').notNull().default(''),
  guestName: text('guest_name').notNull().default(''),
  guestPhone: text('guest_phone').notNull().default(''),
  guestEmail: text('guest_email').notNull().default(''),
  guestId: uuid('guest_id').references(() => guests.id),
  guestComment: text('guest_comment').notNull().default(''),
  cashAmountEur: numeric('cash_amount_eur', { precision: 12, scale: 2, mode: 'number' }),
  createdById: uuid('created_by_id').references(() => users.id),
  source: staySourceEnum('source').notNull().default('manual'),
  state: stayStateEnum('state').notNull().default('active'),
  icalFeedId: uuid('ical_feed_id'),
  icalUid: text('ical_uid'),
  icalSummary: text('ical_summary'),
  icalMissingCount: integer('ical_missing_count').notNull().default(0),
  icalRemoteCheckInOn: date('ical_remote_check_in_on'),
  icalRemoteCheckOutOn: date('ical_remote_check_out_on'),
  icalLocallyEdited: boolean('ical_locally_edited').notNull().default(false),
  icalDateConflict: boolean('ical_date_conflict').notNull().default(false),
  ...timestamps
}, table => [
  check('stay_dates_order', sql`${table.checkOutOn} > ${table.checkInOn}`),
  check('stay_cash_nonnegative', sql`${table.cashAmountEur} IS NULL OR ${table.cashAmountEur} >= 0`),
  check('stay_guest_counts_valid', sql`(${table.source} = 'ical' AND ${table.adultCount} IS NULL AND ${table.childCount} IS NULL) OR (${table.adultCount} >= 1 AND ${table.childCount} >= 0)`),
  index('stays_guest_idx').on(table.guestId, table.organizationId, table.checkInOn),
  index('stay_report_dates_idx').on(table.organizationId, table.checkInOn, table.checkOutOn),
  index('stay_ical_date_conflict_idx').on(table.organizationId).where(sql`${table.icalDateConflict}`),
  uniqueIndex('stay_ical_uid_unique').on(table.icalFeedId, table.icalUid).where(sql`${table.icalUid} IS NOT NULL`)
])

export const icalFeeds = pgTable('ical_feeds', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  apartmentId: uuid('apartment_id').notNull().references(() => apartments.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
  lastError: text('last_error').notNull().default(''),
  createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
  ...timestamps
}, table => [
  uniqueIndex('ical_feed_apartment_unique').on(table.apartmentId),
  index('ical_feed_org_enabled_idx').on(table.organizationId, table.enabled)
])

export const icalIgnoredEvents = pgTable('ical_ignored_events', {
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  feedId: uuid('feed_id').notNull().references(() => icalFeeds.id, { onDelete: 'cascade' }),
  uid: text('uid').notNull()
}, table => [primaryKey({ columns: [table.feedId, table.uid] })])

export const icalConflicts = pgTable('ical_conflicts', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  apartmentId: uuid('apartment_id').notNull().references(() => apartments.id, { onDelete: 'cascade' }),
  importedStayId: uuid('imported_stay_id').notNull().references(() => stays.id, { onDelete: 'cascade' }),
  existingStayId: uuid('existing_stay_id').notNull().references(() => stays.id, { onDelete: 'cascade' }),
  status: text('status').notNull().default('open'),
  decision: text('decision'),
  resolvedById: uuid('resolved_by_id').references(() => users.id, { onDelete: 'set null' }),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  ...timestamps
}, table => [
  uniqueIndex('ical_conflict_open_pair_unique').on(table.importedStayId, table.existingStayId).where(sql`${table.status} IN ('open', 'needs_admin', 'resolving')`),
  index('ical_conflict_org_status_idx').on(table.organizationId, table.status, table.createdAt)
])

export const stayServices = pgTable('stay_services', {
  id: uuid('id').primaryKey().defaultRandom(),
  stayId: uuid('stay_id').notNull().references(() => stays.id, { onDelete: 'cascade' }),
  specialServiceId: uuid('special_service_id').notNull().references(() => specialServices.id),
  nameSnapshot: text('name_snapshot').notNull(),
  nameTranslationsSnapshot: jsonb('name_translations_snapshot').$type<NameTranslations>().notNull().default({}),
  iconNameSnapshot: text('icon_name_snapshot').notNull().default('i-lucide-concierge-bell'),
  priceEurSnapshot: numeric('price_eur_snapshot', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  managerSharePercentSnapshot: integer('manager_share_percent_snapshot').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
}, table => [check('stay_service_price_nonnegative', sql`${table.priceEurSnapshot} >= 0`)])

export const cleanings = pgTable('cleanings', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  apartmentId: uuid('apartment_id').notNull().references(() => apartments.id),
  stayId: uuid('stay_id').unique().references(() => stays.id),
  scheduledOn: date('scheduled_on').notNull(),
  isUrgent: boolean('is_urgent').notNull().default(false),
  urgencyOverride: boolean('urgency_override'),
  status: cleaningStatusEnum('status').notNull().default('unassigned'),
  tariffSnapshot: jsonb('tariff_snapshot').$type<CleaningTariff>().notNull(),
  checklist: jsonb('checklist').$type<ChecklistItem[]>().notNull().default([]),
  checklistCustomized: boolean('checklist_customized'),
  assignmentComment: text('assignment_comment').notNull().default(''),
  comment: text('comment').notNull().default(''),
  hasProblem: boolean('has_problem').notNull().default(false),
  problemDescription: text('problem_description').notNull().default(''),
  startedAt: timestamp('started_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  linenCollected: boolean('linen_collected').notNull().default(false),
  ...timestamps
}, table => [
  index('cleaning_report_date_idx').on(table.organizationId, table.scheduledOn),
  index('cleaning_operational_list_idx').on(table.organizationId, table.status, table.scheduledOn)
])

export const cleaningAssignments = pgTable('cleaning_assignments', {
  cleaningId: uuid('cleaning_id').notNull().references(() => cleanings.id, { onDelete: 'cascade' }),
  cleanerId: uuid('cleaner_id').notNull().references(() => users.id),
  routePosition: integer('route_position').notNull().default(0),
  assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
  acceptedAt: timestamp('accepted_at', { withTimezone: true })
}, table => [
  uniqueIndex('cleaning_assignment_unique').on(table.cleaningId, table.cleanerId),
  index('cleaning_assignment_route_idx').on(table.cleanerId, table.routePosition)
])

export const cleaningProblems = pgTable('cleaning_problems', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  apartmentId: uuid('apartment_id').notNull().references(() => apartments.id),
  cleaningId: uuid('cleaning_id').references(() => cleanings.id, { onDelete: 'set null' }),
  sourceTaskId: uuid('source_task_id'),
  category: taskCategoryEnum('category').notNull().default('general'),
  expectedAmountEur: numeric('expected_amount_eur', { precision: 12, scale: 2, mode: 'number' }),
  description: text('description').notNull(),
  details: text('details').notNull().default(''),
  origin: text('origin').notNull().default('manual'),
  createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  resolvedById: uuid('resolved_by_id').references(() => users.id, { onDelete: 'set null' }),
  resolutionComment: text('resolution_comment').notNull().default(''),
  deletionRequestedAt: timestamp('deletion_requested_at', { withTimezone: true }),
  deletionRequestedById: uuid('deletion_requested_by_id').references(() => users.id, { onDelete: 'set null' }),
  ...timestamps
}, table => [
  check('problem_cash_amount', sql`(${table.category} = 'general' AND ${table.expectedAmountEur} IS NULL) OR (${table.category} = 'cash' AND ${table.expectedAmountEur} IS NOT NULL AND ${table.expectedAmountEur} > 0)`),
  index('cleaning_problem_cleaning_idx').on(table.cleaningId),
  uniqueIndex('cleaning_problem_source_task_unique').on(table.sourceTaskId),
  uniqueIndex('cleaning_problem_guest_count_change_unique').on(table.cleaningId).where(sql`${table.origin} = 'guest_count_change'`),
  index('cleaning_problem_list_idx').on(table.organizationId, table.resolvedAt, table.apartmentId)
])

export const cleaningGuestPreparations = pgTable('cleaning_guest_preparations', {
  cleaningId: uuid('cleaning_id').primaryKey().references(() => cleanings.id, { onDelete: 'cascade' }),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  source: text('source').notNull(),
  stayId: uuid('stay_id'),
  checkInOn: date('check_in_on'),
  adultCount: integer('adult_count'),
  childCount: integer('child_count'),
  guestCount: integer('guest_count').notNull(),
  capturedAt: timestamp('captured_at', { withTimezone: true }).notNull().defaultNow()
}, table => [
  check('cleaning_guest_preparation_source', sql`${table.source} IN ('booking', 'type_default')`),
  check('cleaning_guest_preparation_guest_count', sql`${table.guestCount} >= 1 AND ${table.guestCount} <= 50`),
  index('cleaning_guest_preparation_organization_idx').on(table.organizationId)
])

export const tasks = pgTable('tasks', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  apartmentId: uuid('apartment_id').notNull().references(() => apartments.id),
  createdById: uuid('created_by_id').notNull().references(() => users.id),
  assigneeId: uuid('assignee_id').references(() => users.id),
  problemId: uuid('problem_id').references(() => cleaningProblems.id, { onDelete: 'set null' }),
  category: taskCategoryEnum('category').notNull().default('general'),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  priority: taskPriorityEnum('priority').notNull().default('normal'),
  status: taskStatusEnum('status').notNull().default('open'),
  dueOn: date('due_on'),
  expenses: jsonb('expenses').$type<TaskExpense[]>(),
  ownerCostEur: numeric('owner_cost_eur', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
  assigneePayoutEur: numeric('assignee_payout_eur', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
  checklist: jsonb('checklist').$type<ChecklistItem[]>().notNull().default([]),
  comment: text('comment').notNull().default(''),
  hasProblem: boolean('has_problem').notNull().default(false),
  problemDescription: text('problem_description').notNull().default(''),
  problemDetails: text('problem_details').notNull().default(''),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  ...timestamps
}, table => [
  check('task_owner_cost_nonnegative', sql`${table.ownerCostEur} >= 0`),
  check('task_assignee_payout_nonnegative', sql`${table.assigneePayoutEur} >= 0`),
  index('task_report_date_idx').on(table.organizationId, table.dueOn),
  index('task_operational_list_idx').on(table.organizationId, table.status, table.dueOn),
  index('task_assignee_operational_list_idx').on(table.organizationId, table.assigneeId, table.status, table.dueOn),
  index('task_problem_idx').on(table.problemId)
])

export const cashTaskDetails = pgTable('cash_task_details', {
  taskId: uuid('task_id').primaryKey().references(() => tasks.id, { onDelete: 'cascade' }),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  stayId: uuid('stay_id').references(() => stays.id, { onDelete: 'set null' }),
  cleaningId: uuid('cleaning_id').references(() => cleanings.id, { onDelete: 'set null' }),
  expectedAmountEur: numeric('expected_amount_eur', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  collectedAmountEur: numeric('collected_amount_eur', { precision: 12, scale: 2, mode: 'number' }),
  collectedById: uuid('collected_by_id').references(() => users.id, { onDelete: 'set null' }),
  collectedAt: timestamp('collected_at', { withTimezone: true }),
  receivedAmountEur: numeric('received_amount_eur', { precision: 12, scale: 2, mode: 'number' }),
  receivedById: uuid('received_by_id').references(() => users.id, { onDelete: 'set null' }),
  receivedAt: timestamp('received_at', { withTimezone: true }),
  reportIncluded: boolean('report_included').notNull().default(true),
  reportOccurredOn: date('report_occurred_on'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
}, table => [
  uniqueIndex('cash_task_cleaning_unique').on(table.cleaningId).where(sql`${table.cleaningId} IS NOT NULL`),
  index('cash_task_org_stage_idx').on(table.organizationId, table.collectedAt, table.receivedAt),
  index('cash_task_stay_idx').on(table.stayId),
  check('cash_task_amounts_nonnegative', sql`${table.expectedAmountEur} >= 0 AND (${table.collectedAmountEur} IS NULL OR ${table.collectedAmountEur} >= 0) AND (${table.receivedAmountEur} IS NULL OR ${table.receivedAmountEur} >= 0)`)
])

export const consumables = pgTable('consumables', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  name: text('name').notNull(),
  category: text('category').notNull(),
  unit: text('unit').notNull(),
  ...timestamps
})

export const apartmentTypeConsumableWriteOffs = pgTable('apartment_type_consumable_write_offs', {
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  apartmentTypeId: uuid('apartment_type_id').notNull().references(() => apartmentTypes.id, { onDelete: 'cascade' }),
  consumableId: uuid('consumable_id').notNull().references(() => consumables.id, { onDelete: 'cascade' }),
  quantity: numeric('quantity', { precision: 12, scale: 3 }).notNull(),
  ...timestamps
}, table => [
  primaryKey({ columns: [table.apartmentTypeId, table.consumableId] }),
  index('apartment_type_write_off_org_type_idx').on(table.organizationId, table.apartmentTypeId),
  check('apartment_type_write_off_quantity_positive', sql`${table.quantity} > 0`)
])

export const apartmentConsumables = pgTable('apartment_consumables', {
  id: uuid('id').primaryKey().defaultRandom(),
  apartmentId: uuid('apartment_id').notNull().references(() => apartments.id),
  consumableId: uuid('consumable_id').notNull().references(() => consumables.id),
  minimumQuantity: integer('minimum_quantity').notNull().default(0),
  targetQuantity: integer('target_quantity').notNull().default(0),
  active: boolean('active').notNull().default(true),
  ...timestamps
}, table => [
  uniqueIndex('apartment_consumable_unique').on(table.apartmentId, table.consumableId),
  index('apartment_consumable_report_idx').on(table.apartmentId, table.consumableId),
  check('apartment_consumable_thresholds_valid', sql`${table.minimumQuantity} >= 0 AND ${table.targetQuantity} >= 0 AND (${table.minimumQuantity} = 0 OR ${table.targetQuantity} > ${table.minimumQuantity})`)
])

export const inventoryLots = pgTable('inventory_lots', {
  id: uuid('id').primaryKey().defaultRandom(),
  apartmentId: uuid('apartment_id').notNull().references(() => apartments.id),
  consumableId: uuid('consumable_id').notNull().references(() => consumables.id),
  remainingQuantity: numeric('remaining_quantity', { precision: 12, scale: 3 }).notNull(),
  unitCostEur: numeric('unit_cost_eur', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
}, table => [
  check('inventory_lot_cost_nonnegative', sql`${table.unitCostEur} >= 0`),
  index('inventory_lot_report_idx').on(table.apartmentId, table.consumableId)
])

export const inventoryMovements = pgTable('inventory_movements', {
  id: uuid('id').primaryKey().defaultRandom(),
  apartmentId: uuid('apartment_id').notNull().references(() => apartments.id),
  consumableId: uuid('consumable_id').notNull().references(() => consumables.id),
  type: inventoryMovementEnum('type').notNull(),
  quantity: numeric('quantity', { precision: 12, scale: 3 }).notNull(),
  totalCostEur: numeric('total_cost_eur', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
  sourceType: text('source_type'),
  sourceId: uuid('source_id'),
  origin: text('origin').notNull().default('manual'),
  note: text('note').notNull().default(''),
  createdById: uuid('created_by_id').notNull().references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
}, table => [check('inventory_movement_cost_nonnegative', sql`${table.totalCostEur} >= 0`)])

export const cleaningInventoryReports = pgTable('cleaning_inventory_reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  cleaningId: uuid('cleaning_id').notNull().references(() => cleanings.id, { onDelete: 'cascade' }),
  consumableId: uuid('consumable_id').notNull().references(() => consumables.id),
  usedQuantity: numeric('used_quantity', { precision: 12, scale: 3 }).notNull().default('0'),
  remainingQuantity: numeric('remaining_quantity', { precision: 12, scale: 3 }).notNull(),
  discrepancyQuantity: numeric('discrepancy_quantity', { precision: 12, scale: 3 }).notNull().default('0'),
  reportedById: uuid('reported_by_id').notNull().references(() => users.id),
  reportedAt: timestamp('reported_at', { withTimezone: true }).notNull().defaultNow(),
  appliedAt: timestamp('applied_at', { withTimezone: true }),
  approvedById: uuid('approved_by_id').references(() => users.id, { onDelete: 'set null' }),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  ...timestamps
}, table => [
  uniqueIndex('cleaning_inventory_report_unique').on(table.cleaningId, table.consumableId),
  index('cleaning_inventory_report_org_idx').on(table.organizationId, table.reportedAt),
  index('cleaning_inventory_report_approval_idx').on(table.organizationId, table.approvedAt),
  check('cleaning_inventory_report_quantities_nonnegative', sql`${table.usedQuantity} >= 0 AND ${table.remainingQuantity} >= 0`)
])

export const payoutEntries = pgTable('payout_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  createdById: uuid('created_by_id').notNull().references(() => users.id),
  occurredOn: date('occurred_on').notNull(),
  description: text('description').notNull(),
  amountEur: numeric('amount_eur', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  ...timestamps
}, table => [
  check('payout_amount_nonzero', sql`${table.amountEur} <> 0`),
  index('payout_user_date_idx').on(table.organizationId, table.userId, table.occurredOn)
])

export const financialEntries = pgTable('financial_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  apartmentId: uuid('apartment_id').notNull().references(() => apartments.id),
  taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'cascade' }),
  managerTeamSnapshot: jsonb('manager_team_snapshot').$type<Array<{ id: string, name: string }>>().notNull().default(sql`'[]'::jsonb`),
  type: financialEntryTypeEnum('type').notNull(),
  expenseCategory: managerExpenseCategoryEnum('expense_category'),
  visibility: visibilityEnum('visibility').notNull().default('manager'),
  amountEur: numeric('amount_eur', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  occurredOn: date('occurred_on').notNull(),
  description: text('description').notNull(),
  sourceType: text('source_type').notNull(),
  sourceId: uuid('source_id').notNull(),
  problemId: uuid('problem_id').references(() => cleaningProblems.id, { onDelete: 'cascade' }),
  createdById: uuid('created_by_id').notNull().references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
}, table => [
  uniqueIndex('financial_source_type_id_unique').on(table.sourceType, table.sourceId, table.type),
  index('financial_entries_task_idx').on(table.taskId),
  index('financial_report_date_idx').on(table.organizationId, table.occurredOn)
])

export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  sourceOrganizationId: uuid('source_organization_id').references(() => organizations.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id),
  type: notificationTypeEnum('type').notNull(),
  eventKey: text('event_key'),
  crmVisible: boolean('crm_visible').notNull().default(true),
  title: text('title').notNull(),
  body: text('body').notNull(),
  href: text('href'),
  readAt: timestamp('read_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
}, table => [
  index('notification_user_created_idx').on(table.organizationId, table.userId, table.createdAt),
  index('notification_source_organization_idx').on(table.sourceOrganizationId, table.eventKey).where(sql`source_organization_id is not null`),
  index('notification_system_user_created_idx').on(table.userId, table.createdAt.desc(), table.id.desc()).where(sql`not crm_visible`)
])

export const managerExpenseReports = pgTable('manager_expense_reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  apartmentId: uuid('apartment_id').notNull().references(() => apartments.id, { onDelete: 'cascade' }),
  month: date('month').notNull(),
  cleaningEnabled: boolean('cleaning_enabled').notNull().default(true),
  inventoryEnabled: boolean('inventory_enabled').notNull().default(true),
  taskEnabled: boolean('task_enabled').notNull().default(true),
  otherEnabled: boolean('other_enabled').notNull().default(true),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  publishedById: uuid('published_by_id').references(() => users.id, { onDelete: 'set null' }),
  ...timestamps
}, table => [
  uniqueIndex('manager_expense_report_apartment_month_unique').on(table.organizationId, table.apartmentId, table.month),
  index('manager_expense_report_month_idx').on(table.organizationId, table.month)
])

export const managerExpenseReportLines = pgTable('manager_expense_report_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  reportId: uuid('report_id').notNull().references(() => managerExpenseReports.id, { onDelete: 'cascade' }),
  category: managerExpenseCategoryEnum('category').notNull(),
  description: text('description').notNull(),
  occurredOn: date('occurred_on'),
  amountEur: numeric('amount_eur', { precision: 12, scale: 2, mode: 'number' }).notNull(),
  included: boolean('included').notNull().default(true),
  problemId: uuid('problem_id').references(() => cleaningProblems.id, { onDelete: 'set null' }),
  sourceType: text('source_type'),
  sourceId: uuid('source_id'),
  position: integer('position').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
}, table => [index('manager_expense_report_line_order_idx').on(table.reportId, table.category, table.position)])

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
}, table => [uniqueIndex('push_endpoint_unique').on(table.endpoint)])

export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: uuid('entity_id').notNull(),
  payload: jsonb('payload').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
})

export const authTokens = pgTable('auth_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  type: authTokenTypeEnum('type').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
})

export const attachments = pgTable('attachments', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  entityType: text('entity_type').notNull(),
  entityId: uuid('entity_id').notNull(),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  storageKey: text('storage_key').notNull().unique(),
  position: integer('position').notNull().default(0),
  uploadedById: uuid('uploaded_by_id').notNull().references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
}, table => [index('attachment_apartment_photo_order_idx').on(table.organizationId, table.entityType, table.entityId, table.position, table.createdAt, table.id)])

export interface CleaningTariff {
  ownerTotalEur: number
  cleanerPoolEur: number
  laundryEur: number
  serviceEur: number
}

export const usersRelations = relations(users, ({ many }) => ({
  managedApartmentAssignments: many(apartmentManagers),
  createdStays: many(stays, { relationName: 'stayCreator' }),
  assignedCleanings: many(cleaningAssignments),
  assignedTasks: many(tasks, { relationName: 'taskAssignee' }),
  createdTasks: many(tasks, { relationName: 'taskCreator' }),
  createdProblems: many(cleaningProblems, { relationName: 'problemCreator' }),
  resolvedProblems: many(cleaningProblems, { relationName: 'problemResolver' })
}))

export const apartmentTypesRelations = relations(apartmentTypes, ({ many }) => ({ apartments: many(apartments), autoWriteOffs: many(apartmentTypeConsumableWriteOffs) }))
export const hotelsRelations = relations(hotels, ({ many }) => ({ apartments: many(apartments) }))
export const apartmentsRelations = relations(apartments, ({ one, many }) => ({
  hotel: one(hotels, { fields: [apartments.hotelId], references: [hotels.id] }),
  managerAssignments: many(apartmentManagers),
  type: one(apartmentTypes, { fields: [apartments.apartmentTypeId], references: [apartmentTypes.id] }),
  stays: many(stays),
  icalFeeds: many(icalFeeds),
  icalConflicts: many(icalConflicts),
  cleanings: many(cleanings),
  problems: many(cleaningProblems),
  tasks: many(tasks),
  managerExpenseReports: many(managerExpenseReports)
}))
export const apartmentManagersRelations = relations(apartmentManagers, ({ one }) => ({
  apartment: one(apartments, { fields: [apartmentManagers.apartmentId], references: [apartments.id] }),
  manager: one(users, { fields: [apartmentManagers.userId], references: [users.id] })
}))
export const managerExpenseReportsRelations = relations(managerExpenseReports, ({ one, many }) => ({
  apartment: one(apartments, { fields: [managerExpenseReports.apartmentId], references: [apartments.id] }),
  publishedBy: one(users, { fields: [managerExpenseReports.publishedById], references: [users.id] }),
  lines: many(managerExpenseReportLines)
}))
export const managerExpenseReportLinesRelations = relations(managerExpenseReportLines, ({ one }) => ({
  report: one(managerExpenseReports, { fields: [managerExpenseReportLines.reportId], references: [managerExpenseReports.id] }),
  problem: one(cleaningProblems, { fields: [managerExpenseReportLines.problemId], references: [cleaningProblems.id] })
}))

export const staysRelations = relations(stays, ({ one, many }) => ({
  apartment: one(apartments, { fields: [stays.apartmentId], references: [apartments.id] }),
  createdBy: one(users, { fields: [stays.createdById], references: [users.id], relationName: 'stayCreator' }),
  services: many(stayServices),
  cleaning: one(cleanings),
  icalFeed: one(icalFeeds, { fields: [stays.icalFeedId], references: [icalFeeds.id] }),
  icalAsImportedConflict: many(icalConflicts, { relationName: 'icalImportedStay' }),
  icalAsExistingConflict: many(icalConflicts, { relationName: 'icalExistingStay' })
}))
export const icalFeedsRelations = relations(icalFeeds, ({ one, many }) => ({
  apartment: one(apartments, { fields: [icalFeeds.apartmentId], references: [apartments.id] }),
  events: many(stays)
}))
export const icalConflictsRelations = relations(icalConflicts, ({ one }) => ({
  apartment: one(apartments, { fields: [icalConflicts.apartmentId], references: [apartments.id] }),
  importedStay: one(stays, { fields: [icalConflicts.importedStayId], references: [stays.id], relationName: 'icalImportedStay' }),
  existingStay: one(stays, { fields: [icalConflicts.existingStayId], references: [stays.id], relationName: 'icalExistingStay' })
}))
export const stayServicesRelations = relations(stayServices, ({ one }) => ({
  stay: one(stays, { fields: [stayServices.stayId], references: [stays.id] }),
  service: one(specialServices, { fields: [stayServices.specialServiceId], references: [specialServices.id] })
}))
export const cleaningsRelations = relations(cleanings, ({ one, many }) => ({
  apartment: one(apartments, { fields: [cleanings.apartmentId], references: [apartments.id] }),
  stay: one(stays, { fields: [cleanings.stayId], references: [stays.id] }),
  assignments: many(cleaningAssignments),
  problems: many(cleaningProblems),
  guestPreparation: one(cleaningGuestPreparations),
  inventoryReports: many(cleaningInventoryReports)
}))
export const cleaningGuestPreparationsRelations = relations(cleaningGuestPreparations, ({ one }) => ({
  cleaning: one(cleanings, { fields: [cleaningGuestPreparations.cleaningId], references: [cleanings.id] })
}))
export const cleaningAssignmentsRelations = relations(cleaningAssignments, ({ one }) => ({
  cleaning: one(cleanings, { fields: [cleaningAssignments.cleaningId], references: [cleanings.id] }),
  cleaner: one(users, { fields: [cleaningAssignments.cleanerId], references: [users.id] })
}))
export const cleaningProblemsRelations = relations(cleaningProblems, ({ one }) => ({
  apartment: one(apartments, { fields: [cleaningProblems.apartmentId], references: [apartments.id] }),
  cleaning: one(cleanings, { fields: [cleaningProblems.cleaningId], references: [cleanings.id] }),
  sourceTask: one(tasks, { fields: [cleaningProblems.sourceTaskId], references: [tasks.id], relationName: 'problemSourceTask' }),
  createdBy: one(users, { fields: [cleaningProblems.createdById], references: [users.id], relationName: 'problemCreator' }),
  resolvedBy: one(users, { fields: [cleaningProblems.resolvedById], references: [users.id], relationName: 'problemResolver' }),
  deletionRequestedBy: one(users, { fields: [cleaningProblems.deletionRequestedById], references: [users.id], relationName: 'problemDeletionRequester' })
}))
export const cleaningInventoryReportsRelations = relations(cleaningInventoryReports, ({ one }) => ({
  cleaning: one(cleanings, { fields: [cleaningInventoryReports.cleaningId], references: [cleanings.id] }),
  consumable: one(consumables, { fields: [cleaningInventoryReports.consumableId], references: [consumables.id] }),
  reportedBy: one(users, { fields: [cleaningInventoryReports.reportedById], references: [users.id], relationName: 'inventoryReportReporter' }),
  approvedBy: one(users, { fields: [cleaningInventoryReports.approvedById], references: [users.id], relationName: 'inventoryReportApprover' })
}))
export const tasksRelations = relations(tasks, ({ one }) => ({
  apartment: one(apartments, { fields: [tasks.apartmentId], references: [apartments.id] }),
  assignee: one(users, { fields: [tasks.assigneeId], references: [users.id], relationName: 'taskAssignee' }),
  createdBy: one(users, { fields: [tasks.createdById], references: [users.id], relationName: 'taskCreator' }),
  problem: one(cleaningProblems, { fields: [tasks.problemId], references: [cleaningProblems.id], relationName: 'problemSolutionTask' }),
  cash: one(cashTaskDetails)
}))
export const cashTaskDetailsRelations = relations(cashTaskDetails, ({ one }) => ({
  task: one(tasks, { fields: [cashTaskDetails.taskId], references: [tasks.id] }),
  stay: one(stays, { fields: [cashTaskDetails.stayId], references: [stays.id] }),
  cleaning: one(cleanings, { fields: [cashTaskDetails.cleaningId], references: [cleanings.id] }),
  collectedBy: one(users, { fields: [cashTaskDetails.collectedById], references: [users.id], relationName: 'cashCollector' }),
  receivedBy: one(users, { fields: [cashTaskDetails.receivedById], references: [users.id], relationName: 'cashReceiver' })
}))
export const consumablesRelations = relations(consumables, ({ many }) => ({ apartmentStocks: many(apartmentConsumables), apartmentTypeWriteOffs: many(apartmentTypeConsumableWriteOffs) }))
export const apartmentTypeConsumableWriteOffsRelations = relations(apartmentTypeConsumableWriteOffs, ({ one }) => ({
  apartmentType: one(apartmentTypes, { fields: [apartmentTypeConsumableWriteOffs.apartmentTypeId], references: [apartmentTypes.id] }),
  consumable: one(consumables, { fields: [apartmentTypeConsumableWriteOffs.consumableId], references: [consumables.id] })
}))
export const apartmentConsumablesRelations = relations(apartmentConsumables, ({ one }) => ({
  apartment: one(apartments, { fields: [apartmentConsumables.apartmentId], references: [apartments.id] }),
  consumable: one(consumables, { fields: [apartmentConsumables.consumableId], references: [consumables.id] })
}))


// Platform state is deliberately separate from tenant operational data.
export const systemSettings = pgTable('system_settings', {
  id: text('id').primaryKey().default('platform'),
  registrationMode: text('registration_mode').$type<'self_service' | 'superuser_only'>().notNull().default('superuser_only'),
  ...timestamps
})

export const platformSessions = pgTable('platform_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  organizationId: uuid('organization_id').references(() => organizations.id),
  revision: uuid('revision').notNull().defaultRandom(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
})

export const pendingRegistrations = pgTable('pending_registrations', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  companyName: text('company_name').notNull(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
})

export const platformAuditLogs = pgTable('platform_audit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
  organizationId: uuid('organization_id').references(() => organizations.id),
  action: text('action').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
})

export const registrationAttempts = pgTable('registration_attempts', {
  key: text('key').primaryKey(),
  count: integer('count').notNull(),
  resetsAt: timestamp('resets_at', { withTimezone: true }).notNull()
})

export const systemNotificationEmailPreferences = pgTable('system_notification_email_preferences', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  category: text('category').$type<import('@contracts/system-notifications').SystemEmailCategory>().notNull(),
  enabled: boolean('enabled').notNull()
}, table => [
  primaryKey({ columns: [table.userId, table.category] }),
  check('system_notification_email_category_check', sql`${table.category} in ('setup', 'registration', 'invitationFailure')`)
])

export const dashboardPreferences = pgTable('dashboard_preferences', {
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  view: text('view').$type<import('@contracts/dashboard-bookings').DashboardPreference['view']>().notNull()
}, table => [
  primaryKey({ columns: [table.organizationId, table.userId] }),
  check('dashboard_preferences_view_check', sql`${table.view} in ('cleanings', 'bookings')`)
])

export const notificationPreferences = pgTable('notification_preferences', {
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  eventKey: text('event_key').notNull(),
  crm: boolean('crm').notNull().default(true),
  push: boolean('push').notNull().default(true),
  email: boolean('email').notNull().default(false)
}, table => [primaryKey({ columns: [table.organizationId, table.userId, table.eventKey] })])

export const notificationEmailQueue = pgTable('notification_email_queue', {
  id: uuid('id').primaryKey().defaultRandom(),
  notificationId: uuid('notification_id').notNull().references(() => notifications.id, { onDelete: 'cascade' }),
  status: text('status').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  availableAt: timestamp('available_at', { withTimezone: true }).notNull().defaultNow(),
  leaseUntil: timestamp('lease_until', { withTimezone: true }),
  leaseToken: uuid('lease_token'),
  lastError: text('last_error')
}, table => [uniqueIndex('notification_email_unique_idx').on(table.notificationId), index('notification_email_pending_idx').on(table.status, table.availableAt)])

// Guest-facing content is deliberately separate from operational apartment data.
export const apartmentPublications = pgTable('apartment_publications', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  apartmentId: uuid('apartment_id').notNull().references(() => apartments.id, { onDelete: 'cascade' }),
  published: boolean('published').notNull().default(false),
  slug: text('slug').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  translations: jsonb('translations').$type<import('../../../shared/contracts/publication').PublicationInput['translations']>().notNull(),
  amenities: jsonb('amenities').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  ...timestamps
}, table => [uniqueIndex('apartment_publication_apartment').on(table.apartmentId), uniqueIndex('apartment_publication_slug').on(table.organizationId, table.slug)])

export const apartmentPublicationPhotos = pgTable('apartment_publication_photos', {
  publicationId: uuid('publication_id').notNull().references(() => apartmentPublications.id, { onDelete: 'cascade' }),
  attachmentId: uuid('attachment_id').notNull().references(() => attachments.id, { onDelete: 'cascade' }),
  position: integer('position').notNull()
}, table => [primaryKey({ columns: [table.publicationId, table.attachmentId] })])


export const messagingTemplates = pgTable('messaging_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  text: text('text').notNull(),
}, table => [index('messaging_template_org_idx').on(table.organizationId, table.name, table.id)])

export const messagingConnections = pgTable('messaging_connections', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  channel: text('channel').$type<import('../../../shared/contracts/messaging').MessagingChannel>().notNull().default('telegram'),
  botId: text('bot_id').notNull(),
  botName: text('bot_name').notNull(),
  botUsername: text('bot_username').notNull(),
  encryptedToken: text('encrypted_token').notNull(),
  webhookSecret: text('webhook_secret').notNull(),
  verificationPending: boolean('verification_pending').notNull().default(false),
  connected: boolean('connected').notNull().default(false),
  ...timestamps
}, table => [
  uniqueIndex('messaging_org_channel_idx').on(table.organizationId, table.channel),
  uniqueIndex('messaging_channel_bot_idx').on(table.channel, table.botId),
])

export const messagingContacts = pgTable('messaging_contacts', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  connectionId: uuid('connection_id').notNull().references(() => messagingConnections.id),
  guestId: uuid('guest_id').references(() => guests.id),
  externalId: text('external_id').notNull(),
  name: text('name').notNull(),
  username: text('username').notNull().default(''),
  ...timestamps
}, table => [uniqueIndex('messaging_contact_external_idx').on(table.connectionId, table.externalId), index('messaging_contacts_guest_idx').on(table.guestId, table.organizationId)])

export const messagingConversations = pgTable('messaging_conversations', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  connectionId: uuid('connection_id').notNull().references(() => messagingConnections.id),
  contactId: uuid('contact_id').notNull().references(() => messagingContacts.id),
  stayId: uuid('stay_id').references(() => stays.id, { onDelete: 'set null' }),
  lastAwayPeriod: text('last_away_period'),
  unread: integer('unread').notNull().default(0),
  lastMessageAt: timestamp('last_message_at', { withTimezone: true }).notNull().defaultNow(),
  ...timestamps
}, table => [uniqueIndex('messaging_conversation_contact_idx').on(table.contactId), index('messaging_conversation_org_idx').on(table.organizationId, table.lastMessageAt)])

export const messagingMessages = pgTable('messaging_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  conversationId: uuid('conversation_id').notNull().references(() => messagingConversations.id),
  direction: text('direction').$type<'incoming' | 'outgoing'>().notNull(),
  text: text('text').notNull().default(''),
  status: text('status').$type<import('../../../shared/contracts/messaging').MessageStatus>().notNull(),
  externalId: text('external_id'),
  unsupported: boolean('unsupported').notNull().default(false),
  requestId: uuid('request_id'),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  automated: boolean('automated').notNull().default(false),
  authorId: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
  authorName: text('author_name'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
}, table => [uniqueIndex('messaging_message_request_idx').on(table.organizationId, table.requestId), uniqueIndex('messaging_message_external_idx').on(table.conversationId, table.direction, table.externalId), index('messaging_message_history_idx').on(table.conversationId, table.createdAt, table.id)])

export const messagingAttachments = pgTable('messaging_attachments', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  messageId: uuid('message_id').notNull().references(() => messagingMessages.id),
  name: text('name').notNull(),
  mimeType: text('mime_type').notNull(),
  size: integer('size').notNull(),
  externalFileId: text('external_file_id'),
  storageKey: text('storage_key'),
  available: boolean('available').notNull().default(true)
})

export const messagingOutbox = pgTable('messaging_outbox', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id),
  messageId: uuid('message_id').notNull().unique().references(() => messagingMessages.id),
  attempts: integer('attempts').notNull().default(0),
  availableAt: timestamp('available_at', { withTimezone: true }).notNull().defaultNow(),
  leaseUntil: timestamp('lease_until', { withTimezone: true }),
  leaseToken: uuid('lease_token')
}, table => [index('messaging_outbox_pending_idx').on(table.availableAt)])

export const messagingUpdates = pgTable('messaging_updates', {
  connectionId: uuid('connection_id').notNull().references(() => messagingConnections.id),
  updateId: text('update_id').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow()
}, table => [primaryKey({ columns: [table.connectionId, table.updateId] })])

export const aiAgentConnections = pgTable('ai_agent_connections', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  clientId: text('client_id').notNull(),
  permissions: text('permissions').array().notNull(),
  resource: text('resource').notNull(),
  accessHash: text('access_hash').notNull().unique(),
  accessExpiresAt: timestamp('access_expires_at', { withTimezone: true }).notNull(),
  refreshHash: text('refresh_hash').notNull().unique(),
  refreshExpiresAt: timestamp('refresh_expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
}, table => [uniqueIndex('ai_agent_connection_owner_idx').on(table.organizationId, table.userId, table.clientId)])

export const aiAgentCodes = pgTable('ai_agent_codes', {
  hash: text('hash').primaryKey(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  clientId: text('client_id').notNull(),
  permissions: text('permissions').array().notNull(),
  challenge: text('challenge').notNull(),
  redirectUri: text('redirect_uri').notNull(),
  resource: text('resource').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
}, table => [index('ai_agent_codes_expiry_idx').on(table.expiresAt)])
