import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { and, eq, exists, isNull, sql } from 'drizzle-orm'
import { createError } from 'h3'
import sharp from 'sharp'
import type { Actor } from '../../infrastructure/auth/actor'
import { requireRole } from '../../infrastructure/auth/actor'
import { db } from '../../infrastructure/database/client'
import { apartmentPublications, apartments, attachments, organizations, publicSites, users } from '../../infrastructure/database/schema'
import { fileStorage } from '../../infrastructure/storage/local'
import { contactPhoneSchema, publicSiteInputSchema, publicSitePhotoMaxBytes, publicSitePhotoSlots, publicSiteZone, websiteUrlSchema, type PublicSite, type PublicSitePhotoSlot, type PublicSiteSettings } from '../../../shared/contracts/public-site'
import { validateUploadedImage } from '../attachment/image-upload'

const sitePhotoColumns = { hero: 'heroPhotoKey', footer: 'footerPhotoKey' } as const

export function parseSitePhotoSlot(path: string | undefined) {
  const slot = publicSitePhotoSlots.find(value => path === `${value}-photo`)
  if (!slot) throw createError({ statusCode: 404 })
  return slot
}

function sitePhotoUrl(path: string, key: string | null | undefined) {
  return key ? `${path}?v=${encodeURIComponent(basename(key, '.webp'))}` : ''
}

export async function getPublicSiteSettings(actor: Actor): Promise<PublicSiteSettings> {
  requireRole(actor, 'administrator')
  const [settings] = await db.select().from(publicSites).where(eq(publicSites.organizationId, actor.organizationId))
  const profiles = await db.select({ id: users.id, name: users.name, phone: users.phone, socials: users.socials, photoKey: users.profilePhotoKey }).from(users).where(and(eq(users.organizationId, actor.organizationId), eq(users.status, 'active'))).orderBy(users.name)
  return {
    settings: settings ? {
      enabled: settings.enabled, websiteUrl: settings.websiteUrl ?? '', slug: settings.slug ?? '',
      title: settings.title, description: settings.description, accent: settings.accent, template: settings.template,
      hostUserId: settings.hostUserId, hostDescription: settings.hostDescription, contactKinds: settings.contactKinds
    } : publicSiteInputSchema.parse({ enabled: false, hostUserId: null }),
    addressLocked: Boolean(settings?.addressLocked),
    heroPhotoUrl: sitePhotoUrl('/api/public-site/hero-photo', settings?.heroPhotoKey),
    footerPhotoUrl: sitePhotoUrl('/api/public-site/footer-photo', settings?.footerPhotoKey),
    profiles: profiles.map(({ photoKey, ...profile }) => ({ ...profile, hasPhoto: Boolean(photoKey) }))
  }
}

export async function savePublicSiteSettings(actor: Actor, input: unknown) {
  requireRole(actor, 'administrator')
  const parsed = publicSiteInputSchema.safeParse(input)
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Invalid site settings' })
  const { websiteUrl: submittedUrl, slug, ...data } = parsed.data
  try {
    await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`public-site:${actor.organizationId}`}))`)
      const [current] = await tx.select().from(publicSites).where(eq(publicSites.organizationId, actor.organizationId))
      const legacyUrl = current?.slug ? null : current?.websiteUrl
      if (!legacyUrl && process.env.CRM_BRAND !== 'magicmop') {
        throw createError({ statusCode: 404 })
      }
      if ((legacyUrl && slug) || (current?.addressLocked && slug !== current.slug)) {
        throw createError({ statusCode: 409, data: { code: 'SITE_ADDRESS_LOCKED' } })
      }
      const [host] = data.hostUserId ? await tx.select({ socials: users.socials }).from(users)
        .where(and(eq(users.id, data.hostUserId), eq(users.organizationId, actor.organizationId), eq(users.status, 'active')))
        .for('share') : []
      if (data.hostUserId && !host && (data.enabled || data.hostUserId !== current?.hostUserId)) {
        throw createError({ statusCode: 400, data: { code: 'SITE_PROFILE_REQUIRED' } })
      }
      const websiteUrl = legacyUrl ?? (slug ? `https://${slug}.${publicSiteZone}` : null)
      if (submittedUrl && submittedUrl !== websiteUrl && submittedUrl !== current?.websiteUrl && !slug) {
        throw createError({ statusCode: 409, data: { code: 'SITE_ADDRESS_UNAVAILABLE' } })
      }
      if (data.enabled && !legacyUrl) {
        if (!slug || !data.title) throw createError({ statusCode: 400, data: { code: 'SITE_DETAILS_REQUIRED' } })
        const whatsapp = host?.socials.find(contact => contact.platform === 'whatsapp')?.value
        if (!whatsapp || !data.contactKinds.includes('whatsapp') || !contactPhoneSchema.safeParse(whatsapp).success) {
          throw createError({ statusCode: 400, data: { code: 'SITE_WHATSAPP_REQUIRED' } })
        }
        const [published] = await tx.select({ id: apartments.id }).from(apartmentPublications)
          .innerJoin(apartments, and(eq(apartments.id, apartmentPublications.apartmentId), eq(apartments.organizationId, actor.organizationId)))
          .where(and(
            eq(apartmentPublications.organizationId, actor.organizationId),
            eq(apartmentPublications.published, true),
            eq(apartments.status, 'active'),
            exists(tx.select({ id: attachments.id }).from(attachments).where(and(
              eq(attachments.organizationId, actor.organizationId),
              eq(attachments.entityType, 'apartment'),
              eq(attachments.entityId, apartments.id)
            )))
          )).limit(1)
        if (!published) {
          throw createError({ statusCode: 400, data: { code: 'SITE_APARTMENT_REQUIRED' } })
        }
      }
      const values = { ...data, websiteUrl, slug: slug || null, addressLocked: Boolean(current?.addressLocked || (slug && data.enabled)) }
      await tx.insert(publicSites).values({ ...values, organizationId: actor.organizationId })
        .onConflictDoUpdate({ target: publicSites.organizationId, set: { ...values, updatedAt: new Date() } })
    })
  } catch (error: any) {
    if (error?.code === '23505' || error?.cause?.code === '23505') throw createError({ statusCode: 409, data: { code: 'SITE_ADDRESS_UNAVAILABLE' } })
    throw error
  }
  return getPublicSiteSettings(actor)
}
export async function resolvePublicSite(origin: unknown) {
  const parsed = websiteUrlSchema.safeParse(origin)
  if (!parsed.success) throw createError({ statusCode: 404, statusMessage: 'Сайт не настроен' })
  const [row] = await db.select({
    organizationId: publicSites.organizationId, slug: publicSites.slug, title: publicSites.title,
    description: publicSites.description, accent: publicSites.accent, template: publicSites.template,
    hostDescription: publicSites.hostDescription, contactKinds: publicSites.contactKinds, heroPhotoKey: publicSites.heroPhotoKey, footerPhotoKey: publicSites.footerPhotoKey,
    host: { name: users.name, phone: users.phone, socials: users.socials, profilePhotoKey: users.profilePhotoKey, updatedAt: users.updatedAt }
  }).from(publicSites)
    .innerJoin(organizations, and(eq(organizations.id, publicSites.organizationId), eq(organizations.status, 'active')))
    .innerJoin(users, and(eq(users.id, publicSites.hostUserId), eq(users.organizationId, publicSites.organizationId), eq(users.status, 'active')))
    .where(and(
      eq(publicSites.websiteUrl, parsed.data),
      eq(publicSites.enabled, true),
      process.env.CRM_BRAND === 'magicmop' ? undefined : isNull(publicSites.slug)
    ))
  if (!row) throw createError({ statusCode: 404, statusMessage: 'Сайт не настроен' })
  return { ...row, websiteUrl: parsed.data }
}
export async function publicSiteInfo(origin: unknown): Promise<PublicSite> {
  const { websiteUrl, host, hostDescription, contactKinds, slug, title, description, accent, template, heroPhotoKey, footerPhotoKey } = await resolvePublicSite(origin)
  const socials = host.socials.filter(channel => contactKinds.includes(channel.platform))
  return { websiteUrl, ...(slug ? { branding: { title, description, accent, template } } : {}),
    ...(heroPhotoKey ? { heroPhoto: sitePhotoUrl('/api/catalogue/hero-photo', heroPhotoKey) } : {}),
    ...(footerPhotoKey ? { footerPhoto: sitePhotoUrl('/api/catalogue/footer-photo', footerPhotoKey) } : {}),
    hostName: host.name, whatsapp: socials.find(channel => channel.platform === 'whatsapp')?.value ?? '',
    phone: contactKinds.includes('phone') ? host.phone : '', socials: socials.filter(channel => channel.platform !== 'whatsapp'), hostDescription, hostPhoto: host.profilePhotoKey ? `/api/catalogue/host-photo?v=${encodeURIComponent(host.updatedAt.toISOString())}` : '' }
}
export async function publicHostPhoto(origin: unknown) {
  const { host } = await resolvePublicSite(origin)
  return readSitePhoto(host.profilePhotoKey)
}

export async function publicSitePhoto(origin: unknown, slot: PublicSitePhotoSlot) {
  const site = await resolvePublicSite(origin)
  return readSitePhoto(site[sitePhotoColumns[slot]])
}

export async function settingsSitePhoto(actor: Actor, slot: PublicSitePhotoSlot) {
  requireRole(actor, 'administrator')
  const [site] = await db.select({ photoKey: publicSites[sitePhotoColumns[slot]] }).from(publicSites)
    .where(eq(publicSites.organizationId, actor.organizationId))
  return readSitePhoto(site?.photoKey)
}

async function readSitePhoto(key: string | null | undefined) {
  if (!key) throw createError({ statusCode: 404 })
  try { return await fileStorage.get(key) }
  catch (error: any) { if (error?.code === 'ENOENT') throw createError({ statusCode: 404 }); throw error }
}

export async function setSitePhoto(actor: Actor, slot: PublicSitePhotoSlot, file: { data: Buffer; type?: string } | null) {
  requireRole(actor, 'administrator')
  let content: Buffer | null = null
  if (file) {
    if (file.data.byteLength > publicSitePhotoMaxBytes) throw createError({ statusCode: 413 })
    await validateUploadedImage(file.data, file.type ?? '')
    try {
      content = await sharp(file.data, { limitInputPixels: 40_000_000 }).rotate()
        .resize({ width: 2400, height: 1600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 83 }).toBuffer()
    } catch {
      throw createError({ statusCode: 400, statusMessage: 'Не удалось прочитать изображение' })
    }
  }

  const photoColumn = sitePhotoColumns[slot]
  const nextKey = content ? `${actor.organizationId}/site/${slot}/${randomUUID()}.webp` : null
  let previousKey: string | null = null
  try {
    await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`public-site:${actor.organizationId}`}))`)
      const [site] = await tx.select().from(publicSites).where(eq(publicSites.organizationId, actor.organizationId))
      if (process.env.CRM_BRAND !== 'magicmop' && (!site?.websiteUrl || site.slug)) throw createError({ statusCode: 404 })
      if (!site && !nextKey) return
      previousKey = site?.[photoColumn] ?? null
      if (content && nextKey) await fileStorage.put(nextKey, content)
      await tx.insert(publicSites).values({ organizationId: actor.organizationId, [photoColumn]: nextKey })
        .onConflictDoUpdate({ target: publicSites.organizationId, set: { [photoColumn]: nextKey, updatedAt: new Date() } })
    })
  } catch (error) {
    if (nextKey) await Promise.allSettled([fileStorage.remove(nextKey)])
    throw error
  }
  if (previousKey) await Promise.allSettled([fileStorage.remove(previousKey)])
  return { photoUrl: sitePhotoUrl(`/api/public-site/${slot}-photo`, nextKey) }
}
