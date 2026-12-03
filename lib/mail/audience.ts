import { Types } from 'mongoose';
import connectDB from '@/lib/mongodb';
import MailContact, { newUnsubscribeToken } from '@/models/MailContact';
import type { MailSettingsRecord } from '@/lib/mail/settings';

export const AUDIENCE_SEGMENTS = ['all', 'newsletter', 'buyers', 'custom', 'abandoned'] as const;
export type AudienceSegment = (typeof AUDIENCE_SEGMENTS)[number];

export type MailAudience = {
  segments: AudienceSegment[];
  tags?: string[];
  country?: string;
  minOrders?: number;
  lastOrderFrom?: string;
  lastOrderTo?: string;
  // People picked by hand from those the groups match: only them, or everyone but them.
  selection?: { mode: 'only' | 'except'; ids: string[] };
  // Addresses typed in, whether or not they're contacts yet. They get the
  // email as long as they haven't unsubscribed, bounced or complained.
  extraEmails?: string[];
  extraEmailsConfirmed?: boolean;
};

type ConsentSettings = Pick<MailSettingsRecord, 'buyerMarketing'>;

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function consentFor(settings: ConsentSettings) {
  return settings.buyerMarketing ? { $in: ['opted_in', 'buyer_only'] } : 'opted_in';
}

function segmentClause(segment: AudienceSegment, settings: ConsentSettings): Record<string, unknown> {
  switch (segment) {
    case 'newsletter':
      return { consent: 'opted_in' };
    case 'buyers':
      return { paidOrderCount: { $gt: 0 }, consent: consentFor(settings) };
    case 'custom':
      return { customOrderCount: { $gt: 0 }, consent: consentFor(settings) };
    // Only ever reached when admin picks this segment by name, because these
    // people never completed a purchase.
    case 'abandoned':
      return { paidOrderCount: 0, customOrderCount: 0, unpaidOrderCount: { $gt: 0 } };
    case 'all':
    default:
      return { consent: consentFor(settings) };
  }
}

/** Everyone the chosen groups and filters match, before anyone is picked by hand. */
export function groupFilter(audience: MailAudience, settings: ConsentSettings): Record<string, unknown> {
  // Campaigns saved before groups could be left empty meant the newsletter.
  const segments: AudienceSegment[] = audience.segments ?? ['newsletter'];
  // No groups at all: only the addresses typed in.
  if (!segments.length) return { _id: { $in: [] } };
  const filter: Record<string, unknown> = { $or: segments.map((segment) => segmentClause(segment, settings)) };
  if (audience.tags?.length) filter.tags = { $in: audience.tags };
  if (audience.country?.trim()) filter.country = { $regex: `^${escapeRegex(audience.country.trim())}$`, $options: 'i' };
  if (audience.minOrders && audience.minOrders > 0) filter.paidOrderCount = { $gte: audience.minOrders };
  const lastOrderAt: Record<string, Date> = {};
  if (audience.lastOrderFrom) lastOrderAt.$gte = new Date(audience.lastOrderFrom);
  if (audience.lastOrderTo) {
    // A date with no time means through the end of that day.
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(audience.lastOrderTo);
    lastOrderAt.$lte = new Date(dateOnly ? `${audience.lastOrderTo}T23:59:59.999Z` : audience.lastOrderTo);
  }
  if (Object.keys(lastOrderAt).length) filter.lastOrderAt = lastOrderAt;
  return filter;
}

// Ids as ObjectIds, because an aggregate's $match doesn't convert strings the way find does.
const objectIds = (ids: string[]) => ids.filter((id) => Types.ObjectId.isValid(id)).map((id) => new Types.ObjectId(id));

function matchFilter(audience: MailAudience, settings: ConsentSettings): Record<string, unknown> {
  const filter = groupFilter(audience, settings);
  const selection = audience.selection;
  if (selection?.mode === 'only') return { $and: [filter, { _id: { $in: objectIds(selection.ids) } }] };
  if (selection?.mode === 'except' && selection.ids.length) return { $and: [filter, { _id: { $nin: objectIds(selection.ids) } }] };
  return filter;
}

export function typedRecipients(audience: MailAudience): string[] {
  return [...new Set((audience.extraEmails || []).map((email) => email.trim().toLowerCase()).filter(Boolean))];
}

export function buildAudienceQuery(audience: MailAudience, settings: ConsentSettings): Record<string, unknown> {
  const typed = typedRecipients(audience);
  const reach = typed.length ? { $or: [matchFilter(audience, settings), { email: { $in: typed } }] } : matchFilter(audience, settings);
  return { ...reach, status: 'subscribed' };
}

/**
 * Makes a contact for each typed address that isn't one yet, so it has an
 * unsubscribe link that works and an unsubscribe is remembered. They aren't
 * added to the newsletter: with no consent, no group will pick them up later.
 * Existing contacts are left exactly as they are.
 */
export async function ensureTypedContacts(audience: MailAudience, now = new Date()) {
  const typed = typedRecipients(audience);
  if (!typed.length) return;
  try {
    await MailContact.bulkWrite(typed.map((email) => ({
      updateOne: {
        filter: { email },
        update: { $setOnInsert: { email, status: 'subscribed', consent: 'none', consentSource: 'campaign', sources: ['manual'], tags: [], unsubscribeToken: newUnsubscribeToken(), createdAt: now, updatedAt: now } },
        upsert: true,
      },
    })), { ordered: false });
  } catch (error) {
    // Two admins adding the same address at once: the other one made it.
    if ((error as { code?: number }).code !== 11000 && !(error as { writeErrors?: unknown[] }).writeErrors?.length) throw error;
  }
}

/**
 * The last check before an email leaves. Someone can unsubscribe after a
 * campaign has built its list, and admin can tighten the consent rule mid-send.
 */
export function isEligibleAtSend(
  contact: { status?: string; consent?: string } | null | undefined,
  audience: MailAudience,
  settings: ConsentSettings,
  // Admin typed this address in for this campaign, so only an unsubscribe,
  // bounce or complaint keeps it out.
  typedIn = false,
): boolean {
  if (!contact || contact.status !== 'subscribed') return false;
  if (typedIn) return true;
  if (contact.consent === 'opted_in') return true;
  if (contact.consent === 'buyer_only') return settings.buyerMarketing || Boolean(audience.segments?.includes('abandoned'));
  return Boolean(audience.segments?.includes('abandoned'));
}

export type AudienceCount = {
  eligible: number;
  optedIn: number;
  buyerOnly: number;
  noConsent: number;
  // Typed-in addresses not already counted in a group.
  typedIn: number;
  excluded: { unsubscribed: number; bounced: number; complained: number; invalid: number; pending: number };
};

export async function countAudience(audience: MailAudience, settings: ConsentSettings): Promise<AudienceCount> {
  await connectDB();
  const groups = await MailContact.aggregate([
    { $match: matchFilter(audience, settings) },
    { $group: { _id: { status: '$status', consent: '$consent' }, count: { $sum: 1 } } },
  ]) as Array<{ _id: { status: string; consent: string }; count: number }>;

  const result: AudienceCount = {
    eligible: 0, optedIn: 0, buyerOnly: 0, noConsent: 0, typedIn: 0,
    excluded: { unsubscribed: 0, bounced: 0, complained: 0, invalid: 0, pending: 0 },
  };
  for (const { _id, count } of groups) {
    if (_id.status === 'subscribed') {
      result.eligible += count;
      if (_id.consent === 'opted_in') result.optedIn += count;
      else if (_id.consent === 'buyer_only') result.buyerOnly += count;
      else result.noConsent += count;
    } else if (_id.status in result.excluded) {
      result.excluded[_id.status as keyof AudienceCount['excluded']] += count;
    }
  }

  const typed = typedRecipients(audience);
  if (typed.length) {
    const [known, alreadyCounted] = await Promise.all([
      MailContact.find({ email: { $in: typed } }).select('email status').lean<Array<{ email: string; status: string }>>(),
      MailContact.find({ $and: [matchFilter(audience, settings), { email: { $in: typed } }] }).select('email').lean<Array<{ email: string }>>(),
    ]);
    const statusOf = new Map(known.map((contact) => [contact.email, contact.status]));
    const counted = new Set(alreadyCounted.map((contact) => contact.email));
    for (const email of typed) {
      if (counted.has(email)) continue;
      const status = statusOf.get(email) ?? 'subscribed';
      if (status === 'subscribed') { result.eligible += 1; result.typedIn += 1; }
      else if (status in result.excluded) result.excluded[status as keyof AudienceCount['excluded']] += 1;
    }
  }
  return result;
}

export type AudienceMember = { _id: string; email: string; firstName?: string; lastName?: string; consent: string; paidOrderCount: number; unpaidOrderCount: number; customOrderCount: number; lastOrderAt?: Date };

/** The people the groups match who can be emailed, a page at a time, for picking by hand. */
export async function listAudienceMembers(audience: MailAudience, settings: ConsentSettings, options: { search?: string; page: number; limit: number }) {
  await connectDB();
  const filter: Record<string, unknown> = { $and: [groupFilter(audience, settings), { status: 'subscribed' }] };
  const search = options.search?.trim();
  if (search) {
    const pattern = { $regex: escapeRegex(search), $options: 'i' };
    (filter.$and as unknown[]).push({ $or: [{ email: pattern }, { firstName: pattern }, { lastName: pattern }] });
  }
  const [members, total] = await Promise.all([
    MailContact.find(filter).sort({ lastOrderAt: -1, _id: -1 }).skip((options.page - 1) * options.limit).limit(options.limit)
      .select('email firstName lastName consent paidOrderCount unpaidOrderCount customOrderCount lastOrderAt').lean<AudienceMember[]>(),
    MailContact.countDocuments(filter),
  ]);
  return { total, members: members.map((member) => ({ ...member, _id: String(member._id) })) };
}
