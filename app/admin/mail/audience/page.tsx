'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Download, Plus, RefreshCw, Upload, X } from 'lucide-react';
import toast from 'react-hot-toast';
import PageLoadingState from '@/components/PageLoadingState';
import { Pagination, StatusBadge, cardClass, filterBar, formatDate, formatNumber, hintClass, inputClass, labelClass, listClass, mailApi, primaryButton, secondaryButton, sectionTitle } from '@/components/admin/mail/shared';

const STATUSES = ['', 'subscribed', 'pending', 'unsubscribed', 'bounced', 'complained', 'invalid'];
const CONSENTS = [
  { value: '', label: 'Any consent' },
  { value: 'opted_in', label: 'Opted in' },
  { value: 'buyer_only', label: 'Buyer only' },
  { value: 'none', label: 'No consent' },
];
const SOURCES = [
  { value: '', label: 'Any source' },
  { value: 'newsletter', label: 'Newsletter' },
  { value: 'order', label: 'Orders' },
  { value: 'custom-order', label: 'Custom orders' },
  { value: 'import', label: 'Imported' },
  { value: 'manual', label: 'Added by hand' },
];
const CONSENT_TEXT: Record<string, string> = { opted_in: 'Opted in', buyer_only: 'Buyer only', none: 'No consent' };
const PAGE_SIZE = 25;

function ContactDrawer({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<any>(null);
  const [tags, setTags] = useState('');

  const load = useCallback(async () => {
    try {
      const { data } = await mailApi(`/api/admin/mail/contacts/${id}`);
      setDetail(data);
      setTags((data.contact.tags || []).join(', '));
    } catch (error) {
      toast.error((error as Error).message);
      onClose();
    }
  }, [id, onClose]);

  useEffect(() => { void load(); }, [load]);

  const update = async (body: Record<string, unknown>, message: string) => {
    try {
      await mailApi(`/api/admin/mail/contacts/${id}`, { method: 'PUT', body });
      toast.success(message);
      await load();
      onChanged();
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const contact = detail?.contact;
  return (
    <div className="fixed inset-0 z-[60] flex justify-end bg-zibara-black/80" role="dialog" aria-modal="true" aria-label="Contact details">
      <div className="h-full w-full max-w-lg overflow-y-auto bg-zibara-deep p-5 text-zibara-cream">
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 className="min-w-0 text-sm font-bold">{contact?.email || 'Loading…'}</h2>
          <button aria-label="Close" onClick={onClose} className="-m-2 shrink-0 p-2 text-zibara-cream/85 hover:text-zibara-cream"><X size={18} /></button>
        </div>
        {contact && (
          <div className="space-y-5 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={contact.status} />
              <StatusBadge status={contact.consent} />
            </div>
            <dl className="grid grid-cols-1 gap-x-3 gap-y-2 text-xs min-[360px]:grid-cols-2">
              <div><dt className="text-zibara-cream/85">Name</dt><dd>{[contact.firstName, contact.lastName].filter(Boolean).join(' ') || '—'}</dd></div>
              <div><dt className="text-zibara-cream/85">Country</dt><dd>{contact.country || '—'}</dd></div>
              <div><dt className="text-zibara-cream/85">Consent came from</dt><dd>{contact.consentSource || '—'}</dd></div>
              <div><dt className="text-zibara-cream/85">Consent recorded</dt><dd>{formatDate(contact.consentAt)}</dd></div>
              <div><dt className="text-zibara-cream/85">Paid orders</dt><dd>{formatNumber(contact.paidOrderCount)}</dd></div>
              <div><dt className="text-zibara-cream/85">Last order</dt><dd>{formatDate(contact.lastOrderAt)}</dd></div>
              {contact.unsubscribedAt && <div><dt className="text-zibara-cream/85">Unsubscribed</dt><dd>{formatDate(contact.unsubscribedAt)}</dd></div>}
              {contact.suppressionReason && <div className="min-[360px]:col-span-2"><dt className="text-zibara-cream/85">Reason</dt><dd>{contact.suppressionReason}</dd></div>}
            </dl>

            <div>
              <label htmlFor="contact-tags" className={labelClass}>Tags (comma separated)</label>
 <div className="flex gap-2">
                <input id="contact-tags" className={inputClass} value={tags} onChange={(event) => setTags(event.target.value)} />
 <button onClick={() => update({ tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean) }, 'Tags saved')} className={secondaryButton}>Save</button>
 </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {['subscribed', 'pending'].includes(contact.status) && <button onClick={() => update({ status: 'unsubscribed' }, 'Unsubscribed')} className={secondaryButton}>Unsubscribe</button>}
 {['unsubscribed', 'bounced', 'invalid'].includes(contact.status) && <button onClick={() => update({ status: 'subscribed' }, 'Subscribed')} className={secondaryButton}>Subscribe again</button>}
 {contact.status === 'complained' && <p className="text-xs text-zibara-cream/85">This person marked an email as spam, so they can&apos;t be subscribed again.</p>}
            </div>

            <section>
              <h3 className={sectionTitle}>Orders</h3>
 {detail.orders.length + detail.customOrders.length === 0 ? <p className="text-xs text-zibara-cream/85">None.</p> : (
                <ul className="space-y-1 text-xs">
                  {detail.orders.map((order: any) => (
                    <li key={order._id}><Link href="/admin/orders" className="underline">{order.orderNumber}</Link> · {order.orderStatus} · {order.paymentStatus} · {formatDate(order.createdAt)}</li>
                  ))}
                  {detail.customOrders.map((order: any) => (
                    <li key={order._id}><Link href="/admin/custom-orders" className="underline">Custom {order.itemType}</Link> · {order.status} · {formatDate(order.createdAt)}</li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h3 className={sectionTitle}>Emails</h3>
 {detail.messages.length === 0 ? <p className="text-xs text-zibara-cream/85">None yet.</p> : (
                <ul className="space-y-1.5 text-xs">
                  {detail.messages.map((message: any) => (
                    <li key={message._id} className="flex items-start justify-between gap-2">
                      <span className="min-w-0"><span className="block truncate font-medium">{message.subject || message.templateKey}</span><span className="text-zibara-cream/85">{formatDate(message.sentAt || message.createdAt)}</span></span>
                      <StatusBadge status={['delivered', 'bounced', 'complained'].includes(message.deliveryStatus) ? message.deliveryStatus : message.status} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

function ImportDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [attest, setAttest] = useState(false);
  const [tags, setTags] = useState('');
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<{ created: number; updated: number; suppressed: number; invalid: number } | null>(null);

  const run = async () => {
    setWorking(true);
    try {
      const { data } = await mailApi('/api/admin/mail/contacts/import', {
        body: { csv, attestConsent: attest, tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean) },
      });
      setResult(data);
      onDone();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-zibara-black/80 p-4" role="dialog" aria-modal="true" aria-label="Import contacts">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto bg-zibara-deep p-5 text-zibara-cream">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-bold uppercase tracking-[0.15em]">Import contacts</h2>
          <button aria-label="Close" onClick={onClose} className="-m-2 shrink-0 p-2 text-zibara-cream/85 hover:text-zibara-cream"><X size={18} /></button>
        </div>
        {result ? (
          <div className="space-y-3 text-sm" data-testid="import-result">
            <p><strong>{formatNumber(result.created)}</strong> added, <strong>{formatNumber(result.updated)}</strong> updated.</p>
            {result.suppressed > 0 && <p>{formatNumber(result.suppressed)} left out because they unsubscribed, bounced or complained.</p>}
            {result.invalid > 0 && <p>{formatNumber(result.invalid)} skipped because the address was not valid.</p>}
            <button onClick={onClose} className={primaryButton}>Done</button>
 </div>
        ) : (
          <div className="space-y-4 text-sm">
            <div>
              <label className={labelClass}>CSV file</label>
 <input
                className="w-full max-w-full text-sm"
                type="file"
                accept=".csv,text/csv"
                aria-label="CSV file"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  setFileName(file.name);
                  setCsv(await file.text());
                }}
              />
              <p className={hintClass}>Columns: email, first name, last name, tags. Only email is needed.{fileName ? ` Selected: ${fileName}.` : ''}</p>
            </div>
            <div>
              <label htmlFor="import-tags" className={labelClass}>Tag everyone with (optional)</label>
 <input id="import-tags" className={inputClass} value={tags} onChange={(event) => setTags(event.target.value)} />
 </div>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={attest} onChange={(event) => setAttest(event.target.checked)} />
              <span>Everyone on this list agreed to receive marketing emails from ZIBARASTUDIO.</span>
            </label>
            <p className="text-xs text-zibara-cream/85">Anyone who has unsubscribed, bounced or complained stays that way, even if they are on this list.</p>
            <button onClick={run} disabled={working || !csv || !attest} className={primaryButton}><Upload size={13} /> {working ? 'Importing…' : 'Import'}</button>
 </div>
        )}
      </div>
    </div>
  );
}

function AddContactDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [form, setForm] = useState({ email: '', firstName: '', lastName: '' });
  const [attest, setAttest] = useState(false);
  const [working, setWorking] = useState(false);

  const run = async () => {
    setWorking(true);
    try {
      await mailApi('/api/admin/mail/contacts', { body: { email: form.email, firstName: form.firstName || undefined, lastName: form.lastName || undefined, attestConsent: attest } });
      toast.success('Contact added');
      onDone();
      onClose();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-zibara-black/80 p-4" role="dialog" aria-modal="true" aria-label="Add a contact">
      <div className="w-full max-w-md bg-zibara-deep p-5 text-zibara-cream">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-bold uppercase tracking-[0.15em]">Add a contact</h2>
          <button aria-label="Close" onClick={onClose} className="-m-2 shrink-0 p-2 text-zibara-cream/85 hover:text-zibara-cream"><X size={18} /></button>
        </div>
        <div className="space-y-3 text-sm">
          <div><label htmlFor="add-email" className={labelClass}>Email</label><input id="add-email" type="email" className={inputClass} value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></div>
 <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 min-[360px]:gap-2">
            <div><label htmlFor="add-first" className={labelClass}>First name</label><input id="add-first" className={inputClass} value={form.firstName} onChange={(event) => setForm({ ...form, firstName: event.target.value })} /></div>
 <div><label htmlFor="add-last" className={labelClass}>Last name</label><input id="add-last" className={inputClass} value={form.lastName} onChange={(event) => setForm({ ...form, lastName: event.target.value })} /></div>
 </div>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={attest} onChange={(event) => setAttest(event.target.checked)} />
            <span>This person agreed to receive marketing emails from ZIBARASTUDIO.</span>
          </label>
          <button onClick={run} disabled={working || !form.email || !attest} className={primaryButton}>{working ? 'Adding…' : 'Add contact'}</button>
 </div>
      </div>
    </div>
  );
}

export default function MailAudiencePage() {
  const [contacts, setContacts] = useState<any[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [consent, setConsent] = useState('');
  const [source, setSource] = useState('');
  const [openId, setOpenId] = useState('');
  const [dialog, setDialog] = useState<'' | 'import' | 'add'>('');
  const [syncing, setSyncing] = useState(false);

  const load = useCallback(async () => {
    try {
      const query = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
      if (search.trim()) query.set('q', search.trim());
      if (status) query.set('status', status);
      if (consent) query.set('consent', consent);
      if (source) query.set('source', source);
      const result = await mailApi<any[]>(`/api/admin/mail/contacts?${query}`);
      setContacts(result.data);
      setTotal(result.total);
    } catch (error) {
      toast.error((error as Error).message);
      setContacts((current) => current ?? []);
    }
  }, [consent, page, search, source, status]);

  useEffect(() => {
    const timer = window.setTimeout(load, 200);
    return () => window.clearTimeout(timer);
  }, [load]);

  const sync = async () => {
    setSyncing(true);
    try {
      const { data } = await mailApi('/api/admin/mail/contacts/sync', { body: {} });
      toast.success(`Synced: ${formatNumber(data.created)} new, ${formatNumber(data.updated)} updated`);
      await load();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSyncing(false);
    }
  };

  if (!contacts) return <PageLoadingState label="Loading audience" />;

  return (
    <div>
      <div className="mb-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-end">
        <button onClick={() => setDialog('add')} className={`${primaryButton} sm:order-last`}><Plus size={13} /> Add</button>
        <button onClick={sync} disabled={syncing} className={`${secondaryButton} px-2 sm:px-4`}><RefreshCw size={13} className={syncing ? 'animate-spin' : ''} /> Sync orders</button>
 <button onClick={() => setDialog('import')} className={secondaryButton}><Upload size={13} /> Import</button>
 <button onClick={() => window.location.assign('/api/admin/mail/contacts/export')} className={secondaryButton}><Download size={13} /> Export</button>
 </div>

      <div className={filterBar}>
 <input aria-label="Search contacts" placeholder="Search name or email" className={`${inputClass} col-span-2 lg:col-span-1`} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
        <select aria-label="Filter by status" className={inputClass} value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
 {STATUSES.map((value) => <option key={value} value={value}>{value ? value.charAt(0).toUpperCase() + value.slice(1) : 'Any status'}</option>)}
        </select>
        <select aria-label="Filter by consent" className={inputClass} value={consent} onChange={(event) => { setConsent(event.target.value); setPage(1); }}>
 {CONSENTS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        <select aria-label="Filter by source" className={`${inputClass} col-span-2 lg:col-span-1`} value={source} onChange={(event) => { setSource(event.target.value); setPage(1); }}>
          {SOURCES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </div>

      {contacts.length === 0 ? (
        <div className={`${cardClass} text-center text-sm text-zibara-cream/85`}>No contacts match. Addresses from orders appear here automatically.</div>
      ) : (
        <ul className={listClass}>
 {contacts.map((contact) => (
            <li key={contact._id}>
              <button onClick={() => setOpenId(contact._id)} className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left transition-colors hover:bg-zibara-cream/5 md:px-4" data-testid="contact-row">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{contact.email}</span>
                  <span className="block truncate text-xs text-zibara-cream/85">
                    {[contact.firstName, contact.lastName].filter(Boolean).join(' ') || 'No name'}
                    {` · ${CONSENT_TEXT[contact.consent] || contact.consent}`}
                    {contact.paidOrderCount ? ` · ${formatNumber(contact.paidOrderCount)} paid ${contact.paidOrderCount === 1 ? 'order' : 'orders'}` : ''}
                    {contact.tags?.length ? ` · ${contact.tags.join(', ')}` : ''}
                  </span>
                </span>
                <StatusBadge status={contact.status} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Pagination page={page} limit={PAGE_SIZE} total={total} onChange={setPage} />

      {openId && <ContactDrawer id={openId} onClose={() => setOpenId('')} onChanged={load} />}
      {dialog === 'import' && <ImportDialog onClose={() => setDialog('')} onDone={load} />}
      {dialog === 'add' && <AddContactDialog onClose={() => setDialog('')} onDone={load} />}
    </div>
  );
}
