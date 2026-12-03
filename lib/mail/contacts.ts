import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { publicSiteUrl } from '@/lib/env';
import { logger } from '@/lib/logger';
import connectDB from '@/lib/mongodb';
import CustomOrder from '@/models/CustomOrder';
import MailContact, { newUnsubscribeToken, type MailConsent } from '@/models/MailContact';
import MailSettings from '@/models/MailSettings';
import Order from '@/models/Order';
import { enqueueMail } from '@/lib/mail/queue';
import { getMailSettings, transactionalSender } from '@/lib/mail/settings';
import { buildTemplateMail, loadTemplateContent, newsletterUrls, unsubscribeHeaders } from '@/lib/mail/templates';

const SYNC_CHUNK = 500;
const CONFIRM_TOKEN_TTL_MS = 7 * 24 * 60 * 60_000;
// Limits how often the signup form can make us email one address, so it can't
// be turned into a way of flooding someone's inbox.
const CONFIRM_RESEND_INTERVAL_MS = 10 * 60_000;

const emailSchema = z.string().trim().email().max(320);

export const normalizeEmail = (value: unknown): string | null => {
  const parsed = emailSchema.safeParse(String(value ?? ''));
  return parsed.success ? parsed.data.toLowerCase() : null;
};

export const hashConfirmToken = (token: string) => createHash('sha256').update(token).digest('hex');

const CONSENT_RANK: Record<MailConsent, number> = { none: 0, buyer_only: 1, opted_in: 2 };

export type OrderHarvest = {
  email: string;
  firstName?: string;
  lastName?: string;
  country?: string;
  paid: number;
  unpaid: number;
  custom: number;
  spent: number;
  firstOrderAt?: Date;
  lastOrderAt?: Date;
  lastOptInAt?: Date;
};

const timeOf = (value?: Date | string | null) => (value ? new Date(value).getTime() : 0);

// Two syncs racing to add one person: the unique email did its job, and either
// copy is correct. Passing it on would also put an address in the logs.
async function bulkWriteAllowingDuplicates(operations: any[]) {
  try {
    await MailContact.bulkWrite(operations, { ordered: false });
  } catch (error) {
    const writeErrors = (error as { writeErrors?: Array<{ code?: number; err?: { code?: number } }> }).writeErrors;
    const onlyDuplicates = writeErrors?.length
      ? writeErrors.every((entry) => (entry.code ?? entry.err?.code) === 11000)
      : (error as { code?: number }).code === 11000;
    if (!onlyDuplicates) throw error;
  }
}

/**
 * What one sync changes about a contact. Pure, so the rules can be read and
 * tested on their own. Above all: an order never re-subscribes someone who
 * unsubscribed, bounced or complained. Only a newer, explicit opt-in can bring
 * back someone who unsubscribed.
 */
export function mergeHarvestIntoContact(existing: any | null, harvest: OrderHarvest) {
  const bought = harvest.paid > 0 || harvest.custom > 0;
  const earned: MailConsent = harvest.lastOptInAt ? 'opted_in' : bought ? 'buyer_only' : 'none';
  const sources = [...(harvest.paid + harvest.unpaid > 0 ? ['order'] : []), ...(harvest.custom > 0 ? ['custom-order'] : [])];
  const stats = {
    paidOrderCount: harvest.paid,
    unpaidOrderCount: harvest.unpaid,
    customOrderCount: harvest.custom,
    totalSpentBase: harvest.spent,
    ...(harvest.firstOrderAt ? { firstOrderAt: harvest.firstOrderAt } : {}),
    ...(harvest.lastOrderAt ? { lastOrderAt: harvest.lastOrderAt } : {}),
    ...(harvest.lastOptInAt ? { lastOptInAt: harvest.lastOptInAt } : {}),
  };

  if (!existing) {
    return {
      insert: {
        email: harvest.email,
        firstName: harvest.firstName,
        lastName: harvest.lastName,
        country: harvest.country,
        status: 'subscribed',
        consent: earned,
        consentSource: earned === 'opted_in' ? 'checkout' : earned === 'buyer_only' ? 'order' : undefined,
        consentAt: harvest.lastOptInAt ?? harvest.lastOrderAt,
        sources,
        unsubscribeToken: newUnsubscribeToken(),
        ...stats,
      },
    };
  }

  const set: Record<string, unknown> = { ...stats, updatedAt: new Date() };
  if (!existing.firstName && harvest.firstName) set.firstName = harvest.firstName;
  if (!existing.lastName && harvest.lastName) set.lastName = harvest.lastName;
  if (harvest.country) set.country = harvest.country;

  const canUpgrade = CONSENT_RANK[earned] > CONSENT_RANK[existing.consent as MailConsent];
  if (existing.status === 'subscribed' || existing.status === 'pending') {
    if (canUpgrade) {
      set.consent = earned;
      set.consentSource = earned === 'opted_in' ? 'checkout' : 'order';
      set.consentAt = harvest.lastOptInAt ?? harvest.lastOrderAt ?? new Date();
    }
    // Someone who never finished confirming but then bought is now a customer.
    if (existing.status === 'pending' && earned !== 'none') set.status = 'subscribed';
  } else if (existing.status === 'unsubscribed' && timeOf(harvest.lastOptInAt) > timeOf(existing.unsubscribedAt)) {
    set.status = 'subscribed';
    set.consent = 'opted_in';
    set.consentSource = 'checkout';
    set.consentAt = harvest.lastOptInAt;
    return { update: { $set: set, $unset: { unsubscribedAt: 1 }, $addToSet: { sources: { $each: sources } } } };
  }
  return { update: { $set: set, $addToSet: { sources: { $each: sources } } } };
}

const PAID_STATUSES = ['paid', 'refunded'];

// `$type` alone also matches an array holding a string, and `$trim` throws on an
// array, so one such record would stop the whole list being built.
const isString = (field: string) => ({ $expr: { $eq: [{ $type: field }, 'string'] } });

async function harvestOrders(emails?: string[]) {
  return Order.aggregate([
    // Test checkouts aren't real customers.
    { $match: { ...isString('$customer.email'), paymentMethod: { $ne: 'test' } } },
    { $addFields: { normalized: { $toLower: { $trim: { input: '$customer.email' } } } } },
    ...(emails ? [{ $match: { normalized: { $in: emails } } }] : []),
    { $sort: { createdAt: 1 as const } },
    {
      $group: {
        _id: '$normalized',
        firstName: { $last: '$customer.firstName' },
        lastName: { $last: '$customer.lastName' },
        country: { $last: '$customer.country' },
        paid: { $sum: { $cond: [{ $in: ['$paymentStatus', PAID_STATUSES] }, 1, 0] } },
        unpaid: { $sum: { $cond: [{ $in: ['$paymentStatus', PAID_STATUSES] }, 0, 1] } },
        spent: { $sum: { $cond: [{ $in: ['$paymentStatus', PAID_STATUSES] }, { $ifNull: ['$baseTotal', '$total'] }, 0] } },
        firstOrderAt: { $min: '$createdAt' },
        lastOrderAt: { $max: '$createdAt' },
        lastOptInAt: { $max: { $cond: [{ $eq: ['$customer.marketingOptIn', true] }, '$createdAt', null] } },
      },
    },
  ]);
}

async function harvestCustomOrders(emails?: string[]) {
  return CustomOrder.aggregate([
    { $match: isString('$email') },
    { $addFields: { normalized: { $toLower: { $trim: { input: '$email' } } } } },
    ...(emails ? [{ $match: { normalized: { $in: emails } } }] : []),
    { $sort: { createdAt: 1 as const } },
    {
      $group: {
        _id: '$normalized',
        firstName: { $last: '$firstName' },
        lastName: { $last: '$lastName' },
        custom: { $sum: 1 },
        firstOrderAt: { $min: '$createdAt' },
        lastOrderAt: { $max: '$createdAt' },
      },
    },
  ]);
}

async function changedEmails(since: Date): Promise<string[]> {
  const changedSince = { $or: [{ updatedAt: { $gte: since } }, { createdAt: { $gte: since } }] };
  const [orders, custom] = await Promise.all([
    Order.aggregate([
      { $match: { ...changedSince, ...isString('$customer.email') } },
      { $group: { _id: { $toLower: { $trim: { input: '$customer.email' } } } } },
    ]),
    CustomOrder.aggregate([
      { $match: { ...changedSince, ...isString('$email') } },
      { $group: { _id: { $toLower: { $trim: { input: '$email' } } } } },
    ]),
  ]);
  return [...new Set([...orders, ...custom].map((row: { _id: string }) => row._id))];
}

export type SyncResult = { scanned: number; created: number; updated: number; invalid: number };

/**
 * Builds the contact list from orders and custom orders. It only reads orders,
 * so a bug here can't touch payments, and every count is recomputed rather than
 * incremented, so running it twice changes nothing. It never sends any email.
 */
export async function syncContactsFromOrders(options: { full?: boolean } = {}): Promise<SyncResult> {
  await connectDB();
  const settings = await getMailSettings();
  const startedAt = new Date();
  // Started a little early, so an order saved during the last run isn't missed.
  const since = !options.full && settings.lastSyncAt ? new Date(new Date(settings.lastSyncAt).getTime() - 60_000) : null;
  const emails = since ? await changedEmails(since) : undefined;
  const result: SyncResult = { scanned: 0, created: 0, updated: 0, invalid: 0 };

  if (!emails || emails.length) {
    const [orderRows, customRows] = await Promise.all([harvestOrders(emails), harvestCustomOrders(emails)]);
    const byEmail = new Map<string, OrderHarvest>();
    for (const row of orderRows as any[]) {
      byEmail.set(row._id, {
        email: row._id, firstName: row.firstName, lastName: row.lastName, country: row.country,
        paid: row.paid, unpaid: row.unpaid, custom: 0, spent: row.spent,
        firstOrderAt: row.firstOrderAt, lastOrderAt: row.lastOrderAt, lastOptInAt: row.lastOptInAt ?? undefined,
      });
    }
    for (const row of customRows as any[]) {
      const existing = byEmail.get(row._id);
      if (existing) {
        existing.custom = row.custom;
        if (timeOf(row.lastOrderAt) > timeOf(existing.lastOrderAt)) existing.lastOrderAt = row.lastOrderAt;
        if (timeOf(row.firstOrderAt) < timeOf(existing.firstOrderAt)) existing.firstOrderAt = row.firstOrderAt;
        existing.firstName ||= row.firstName;
        existing.lastName ||= row.lastName;
      } else {
        byEmail.set(row._id, {
          email: row._id, firstName: row.firstName, lastName: row.lastName,
          paid: 0, unpaid: 0, custom: row.custom, spent: 0,
          firstOrderAt: row.firstOrderAt, lastOrderAt: row.lastOrderAt,
        });
      }
    }

    const harvests = [...byEmail.values()];
    result.scanned = harvests.length;
    for (let start = 0; start < harvests.length; start += SYNC_CHUNK) {
      const chunk = harvests.slice(start, start + SYNC_CHUNK).filter((harvest) => {
        if (normalizeEmail(harvest.email)) return true;
        result.invalid += 1;
        return false;
      });
      if (!chunk.length) continue;
      const existing = await MailContact.find({ email: { $in: chunk.map((harvest) => harvest.email) } }).lean() as any[];
      const byContactEmail = new Map(existing.map((contact) => [contact.email, contact]));
      const operations = chunk.map((harvest) => {
        const contact = byContactEmail.get(harvest.email) ?? null;
        const merge = mergeHarvestIntoContact(contact, harvest);
        if (merge.insert) {
          result.created += 1;
          // The email is the filter, so two syncs racing can't create two people.
          return { updateOne: { filter: { email: harvest.email }, update: { $setOnInsert: merge.insert }, upsert: true } };
        }
        result.updated += 1;
        return { updateOne: { filter: { _id: contact._id }, update: merge.update } };
      });
      await bulkWriteAllowingDuplicates(operations);
    }
  }

  await MailSettings.updateOne({ key: 'default' }, { $set: { lastSyncAt: startedAt } });
  return result;
}

async function queueConfirmEmail(contact: any, token: string) {
  const settings = await getMailSettings();
  const content = await loadTemplateContent('newsletter-confirm');
  const mail = buildTemplateMail('newsletter-confirm', {
    vars: {
      firstName: contact.firstName,
      email: contact.email,
      confirmUrl: `${publicSiteUrl()}/newsletter/confirm?token=${encodeURIComponent(token)}`,
    },
  }, content);
  await enqueueMail({
    templateKey: 'newsletter-confirm',
    to: contact.email,
    from: transactionalSender(settings),
    replyTo: settings.replyTo || undefined,
    ...mail,
    dedupeKey: `contact:${String(contact._id)}:confirm:${hashConfirmToken(token).slice(0, 16)}`,
    refType: 'contact',
    refId: contact._id,
    contactId: contact._id,
  });
}

async function queueWelcomeEmail(contact: any) {
  const settings = await getMailSettings();
  if (!settings.automation.newsletterWelcome) return;
  const urls = newsletterUrls(contact.unsubscribeToken);
  const content = await loadTemplateContent('newsletter-welcome');
  const mail = buildTemplateMail('newsletter-welcome', {
    vars: { firstName: contact.firstName, email: contact.email, shopUrl: `${publicSiteUrl()}/shop`, unsubscribeUrl: urls.unsubscribeUrl },
    legal: { unsubscribeUrl: urls.unsubscribeUrl, postalAddress: settings.postalAddress },
  }, content);
  await enqueueMail({
    templateKey: 'newsletter-welcome',
    to: contact.email,
    from: transactionalSender(settings),
    replyTo: settings.replyTo || undefined,
    headers: unsubscribeHeaders(urls.oneClickUrl),
    ...mail,
    dedupeKey: `contact:${String(contact._id)}:welcome`,
    refType: 'contact',
    refId: contact._id,
    contactId: contact._id,
  });
}

async function findOrCreateContact(email: string, fields: Record<string, unknown>): Promise<{ contact: any; created: boolean }> {
  try {
    const result = await MailContact.findOneAndUpdate(
      { email },
      { $setOnInsert: { email, unsubscribeToken: newUnsubscribeToken(), ...fields } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, includeResultMetadata: true },
    ).lean() as any;
    return { contact: result.value, created: !result.lastErrorObject?.updatedExisting };
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    return { contact: await MailContact.findOne({ email }).lean(), created: false };
  }
}

async function startConfirmation(contact: any, source: string) {
  const now = new Date();
  const token = randomBytes(24).toString('base64url');
  const claimed = await MailContact.findOneAndUpdate(
    {
      _id: contact._id,
      $or: [{ confirmSentAt: { $exists: false } }, { confirmSentAt: { $lt: new Date(now.getTime() - CONFIRM_RESEND_INTERVAL_MS) } }],
    },
    {
      $set: {
        confirmTokenHash: hashConfirmToken(token),
        confirmExpiresAt: new Date(now.getTime() + CONFIRM_TOKEN_TTL_MS),
        confirmSentAt: now,
        confirmSource: source,
        updatedAt: now,
      },
    },
    { returnDocument: 'after' },
  ).lean();
  if (claimed) await queueConfirmEmail(claimed, token);
}

/**
 * Handles a newsletter signup. It reports nothing back on purpose: the form
 * gives the same answer whatever this address's state, so nobody can use it to
 * test who is on the list.
 */
export async function subscribeToNewsletter(input: { email: string; firstName?: string; source?: string }): Promise<void> {
  await connectDB();
  const email = normalizeEmail(input.email);
  if (!email) return;
  const source = input.source || 'footer';
  const settings = await getMailSettings();
  const now = new Date();

  const { contact, created } = await findOrCreateContact(email, {
    firstName: input.firstName,
    status: settings.doubleOptIn ? 'pending' : 'subscribed',
    consent: settings.doubleOptIn ? 'none' : 'opted_in',
    consentSource: settings.doubleOptIn ? undefined : source,
    consentAt: settings.doubleOptIn ? undefined : now,
    lastOptInAt: settings.doubleOptIn ? undefined : now,
    sources: ['newsletter'],
  });
  const status = contact.status as string;

  if (['bounced', 'complained', 'invalid'].includes(status)) return;
  if (status === 'subscribed' && contact.consent === 'opted_in') {
    // Just created with double opt-in off. Anyone already opted in hears nothing.
    if (created) await queueWelcomeEmail(contact);
    return;
  }

  // Someone who left has to prove it's really them coming back, whatever the
  // double opt-in setting. Otherwise anyone could re-subscribe them.
  if (settings.doubleOptIn || status === 'unsubscribed') {
    await startConfirmation(contact, source);
    return;
  }

  const upgraded = await MailContact.findOneAndUpdate(
    { _id: contact._id },
    {
      $set: { status: 'subscribed', consent: 'opted_in', consentSource: source, consentAt: now, lastOptInAt: now, updatedAt: now },
      $addToSet: { sources: 'newsletter' },
    },
    { returnDocument: 'after' },
  ).lean();
  await queueWelcomeEmail(upgraded);
}

export async function confirmSubscription(token: string): Promise<boolean> {
  await connectDB();
  const now = new Date();
  const contact = await MailContact.findOne({ confirmTokenHash: hashConfirmToken(token), confirmExpiresAt: { $gt: now } }).lean() as any;
  if (!contact) return false;
  if (['bounced', 'complained', 'invalid'].includes(contact.status)) return false;
  const confirmed = await MailContact.findOneAndUpdate(
    { _id: contact._id, confirmTokenHash: contact.confirmTokenHash },
    {
      $set: { status: 'subscribed', consent: 'opted_in', consentSource: contact.confirmSource || 'newsletter', consentAt: now, lastOptInAt: now, updatedAt: now },
      $unset: { confirmTokenHash: 1, confirmExpiresAt: 1, unsubscribedAt: 1 },
      $addToSet: { sources: 'newsletter' },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!confirmed) return false;
  try {
    await queueWelcomeEmail(confirmed);
  } catch (error) {
    // They are confirmed either way. Losing a welcome email isn't worth an error page.
    logger.warn('mail.welcome_queue_failed', { contactId: String(contact._id), error: error instanceof Error ? error.message : String(error) });
  }
  return true;
}

export async function unsubscribeByToken(token: string): Promise<boolean> {
  await connectDB();
  const contact = await MailContact.findOne({ unsubscribeToken: token }).select('_id status').lean() as { _id: unknown; status: string } | null;
  if (!contact) return false;
  if (['subscribed', 'pending'].includes(contact.status)) {
    const now = new Date();
    await MailContact.updateOne(
      { _id: contact._id, status: { $in: ['subscribed', 'pending'] } },
      { $set: { status: 'unsubscribed', unsubscribedAt: now, updatedAt: now }, $unset: { confirmTokenHash: 1, confirmExpiresAt: 1 } },
    );
  }
  return true;
}

export async function resubscribeByToken(token: string): Promise<boolean> {
  await connectDB();
  const now = new Date();
  const contact = await MailContact.findOneAndUpdate(
    { unsubscribeToken: token, status: 'unsubscribed' },
    {
      $set: { status: 'subscribed', consent: 'opted_in', consentSource: 'resubscribe', consentAt: now, lastOptInAt: now, updatedAt: now },
      $unset: { unsubscribedAt: 1 },
      $addToSet: { sources: 'newsletter' },
    },
    { returnDocument: 'after' },
  ).lean();
  return Boolean(contact);
}

export async function isValidUnsubscribeToken(token: string): Promise<{ valid: boolean; status?: string }> {
  await connectDB();
  const contact = await MailContact.findOne({ unsubscribeToken: token }).select('status').lean() as { status: string } | null;
  return contact ? { valid: true, status: contact.status } : { valid: false };
}

// A hard bounce or complaint outranks everything, and a complaint is final.
export async function suppressContact(email: string, status: 'bounced' | 'complained', reason: string): Promise<void> {
  const normalized = normalizeEmail(email);
  if (!normalized) return;
  const now = new Date();
  await MailContact.updateOne(
    { email: normalized, status: { $ne: 'complained' } },
    { $set: { status, suppressedAt: now, suppressionReason: reason.slice(0, 500), updatedAt: now } },
  );
}

export async function markContactInvalid(contactId: unknown, reason: string): Promise<void> {
  const now = new Date();
  await MailContact.updateOne(
    { _id: contactId, status: { $in: ['subscribed', 'pending'] } },
    { $set: { status: 'invalid', suppressedAt: now, suppressionReason: reason.slice(0, 500), updatedAt: now } },
  );
}

export type ImportRow = { email: string; firstName?: string; lastName?: string; tags?: string[] };

export type ImportResult = { created: number; updated: number; suppressed: number; invalid: number };

/**
 * Adds contacts admin has told us agreed to hear from us. An address that has
 * unsubscribed, bounced or complained stays that way: an old spreadsheet must
 * never bring back someone who asked to leave.
 */
export async function importContacts(rows: ImportRow[], options: { source: string }): Promise<ImportResult> {
  await connectDB();
  const result: ImportResult = { created: 0, updated: 0, suppressed: 0, invalid: 0 };
  const unique = new Map<string, ImportRow>();
  for (const row of rows) {
    const email = normalizeEmail(row.email);
    if (!email) {
      result.invalid += 1;
      continue;
    }
    // The same person twice in a sheet adds up, rather than the later row
    // wiping what the earlier one said.
    const earlier = unique.get(email);
    unique.set(email, {
      email,
      firstName: earlier?.firstName || row.firstName,
      lastName: earlier?.lastName || row.lastName,
      tags: [...new Set([...(earlier?.tags || []), ...(row.tags || [])])],
    });
  }
  const all = [...unique.values()];
  for (let start = 0; start < all.length; start += SYNC_CHUNK) {
    const chunk = all.slice(start, start + SYNC_CHUNK);
    const existing = await MailContact.find({ email: { $in: chunk.map((row) => row.email) } }).lean() as any[];
    const byEmail = new Map(existing.map((contact) => [contact.email, contact]));
    const now = new Date();
    const operations = chunk.flatMap((row): any[] => {
      const contact = byEmail.get(row.email);
      if (!contact) {
        result.created += 1;
        return [{
          updateOne: {
            filter: { email: row.email },
            update: {
              $setOnInsert: {
                email: row.email,
                firstName: row.firstName,
                lastName: row.lastName,
                status: 'subscribed',
                consent: 'opted_in',
                consentSource: options.source,
                consentAt: now,
                lastOptInAt: now,
                sources: [options.source],
                tags: row.tags || [],
                unsubscribeToken: newUnsubscribeToken(),
                createdAt: now,
                updatedAt: now,
              },
            },
            upsert: true,
          },
        }];
      }
      if (['unsubscribed', 'bounced', 'complained', 'invalid'].includes(contact.status)) {
        result.suppressed += 1;
        return [];
      }
      result.updated += 1;
      return [{
        updateOne: {
          filter: { _id: contact._id },
          update: {
            $set: {
              ...(row.firstName && !contact.firstName ? { firstName: row.firstName } : {}),
              ...(row.lastName && !contact.lastName ? { lastName: row.lastName } : {}),
              status: 'subscribed',
              consent: 'opted_in',
              consentSource: options.source,
              consentAt: now,
              lastOptInAt: now,
              updatedAt: now,
            },
            $addToSet: { sources: options.source, tags: { $each: row.tags || [] } },
          },
        },
      }];
    });
    if (operations.length) await bulkWriteAllowingDuplicates(operations);
  }
  return result;
}
