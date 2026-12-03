import './load-env';
import connectDB from '../lib/mongodb';
import MailTemplate from '../models/MailTemplate';
import SiteContent from '../models/SiteContent';
import { syncContactsFromOrders } from '../lib/mail/contacts';
import { ensureMailIndexes } from '../lib/mail/worker';
import mongoose from 'mongoose';

/**
 * Prepares the database for the mail system. Safe to run any number of times,
 * and it sends nothing: it builds the indexes the queue relies on for its
 * no-duplicates guarantee, carries over receipt wording saved on the old page,
 * and builds the first contact list from existing orders.
 */
async function main() {
  await connectDB();
  await ensureMailIndexes();

  const legacy = await SiteContent.find({ key: { $in: ['email_order_subject', 'email_order_intro', 'email_order_footer'] } }).lean() as Array<{ key: string; value: unknown }>;
  const fields: Record<string, string> = { email_order_subject: 'subject', email_order_intro: 'body', email_order_footer: 'footer' };
  const set = Object.fromEntries(legacy.filter((doc) => typeof doc.value === 'string' && doc.value.trim()).map((doc) => [fields[doc.key], doc.value]));
  if (Object.keys(set).length && !(await MailTemplate.exists({ key: 'order-confirmed' }))) {
    await MailTemplate.create({ key: 'order-confirmed', ...set, updatedBy: 'migration' });
    console.log(`Carried over ${Object.keys(set).length} saved receipt fields.`);
  }

  const sync = await syncContactsFromOrders({ full: true });
  console.log(`Contacts from orders: ${sync.created} new, ${sync.updated} updated, ${sync.invalid} invalid addresses skipped.`);
  await mongoose.disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
