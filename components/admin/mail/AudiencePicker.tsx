'use client';

import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { cardClass, formatDate, hintClass, inputClass, labelClass, listClass, mailApi, StatusBadge } from '@/components/admin/mail/shared';

export type AudienceSelection = { mode: 'only' | 'except'; ids: string[] };
type Member = { _id: string; email: string; firstName?: string; lastName?: string; consent: string; paidOrderCount: number; unpaidOrderCount: number; customOrderCount: number; lastOrderAt?: string };

const MAX_TYPED = 500;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Addresses from free text: one per line, or separated by commas, spaces or semicolons. */
export function parseTypedEmails(text: string) {
  const parts = text.split(/[\s,;]+/).map((part) => part.trim().replace(/^<|>$/g, '').toLowerCase()).filter(Boolean);
  const valid = [...new Set(parts.filter((part) => EMAIL.test(part)))];
  const invalid = [...new Set(parts.filter((part) => !EMAIL.test(part)))];
  return { valid, invalid };
}

const isTicked = (selection: AudienceSelection | undefined, id: string) =>
  !selection || (selection.mode === 'only' ? selection.ids.includes(id) : !selection.ids.includes(id));

/**
 * Everyone the chosen groups match, ticked, so admin can untick a few, or untick
 * everyone and tick just the ones they want.
 */
export function MemberPicker({ groups, selection, onChange }: {
  groups: Record<string, unknown>;
  selection: AudienceSelection | undefined;
  onChange: (next: AudienceSelection | undefined) => void;
}) {
  const [open, setOpen] = useState(Boolean(selection));
  const [search, setSearch] = useState('');
  const [members, setMembers] = useState<Member[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const groupKey = JSON.stringify(groups);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    const timer = window.setTimeout(() => {
      mailApi<{ total: number; members: Member[] }>('/api/admin/mail/audience/members', { body: { audience: JSON.parse(groupKey), search: search.trim() || undefined, page } })
        .then(({ data }) => {
          if (!active) return;
          setTotal(data.total);
          setMembers((current) => (page === 1 ? data.members : [...current, ...data.members]));
        })
        .catch((error: Error) => toast.error(error.message))
        .finally(() => { if (active) setLoading(false); });
    }, page === 1 ? 250 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [groupKey, open, page, search]);

  const toggle = (id: string) => {
    if (!selection) return onChange({ mode: 'except', ids: [id] });
    const ids = selection.ids.includes(id) ? selection.ids.filter((item) => item !== id) : [...selection.ids, id];
    if (selection.mode === 'except' && !ids.length) return onChange(undefined);
    onChange({ mode: selection.mode, ids });
  };

  const summary = !selection
    ? 'Everyone in the groups above.'
    : selection.mode === 'only'
      ? `Only the ${selection.ids.length} ${selection.ids.length === 1 ? 'person' : 'people'} you ticked.`
      : `Everyone except the ${selection.ids.length} ${selection.ids.length === 1 ? 'person' : 'people'} you unticked.`;

  return (
    <details className={cardClass} open={open} onToggle={(event) => setOpen((event.target as HTMLDetailsElement).open)} data-testid="member-picker">
      <summary className="cursor-pointer text-sm font-semibold">Choose people (optional)</summary>
      <p className={`${hintClass} mb-3`}>{summary} Untick anyone who shouldn&apos;t get it, or untick everyone and tick just the ones you want.</p>
      <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <input aria-label="Search people" placeholder="Search by name or email" className={inputClass} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
 <button type="button" onClick={() => onChange(undefined)} className="h-11 border border-solid border-zibara-cream/20 px-3 text-xs font-semibold uppercase tracking-wider">Tick everyone</button>
        <button type="button" onClick={() => onChange({ mode: 'only', ids: [] })} className="h-11 border border-solid border-zibara-cream/20 px-3 text-xs font-semibold uppercase tracking-wider">Untick everyone</button>
      </div>
      {members.length ? (
        <ul className={`${listClass} max-h-[420px] overflow-y-auto`}>
          {members.map((member) => {
            const name = [member.firstName, member.lastName].filter(Boolean).join(' ');
            const orders = [member.paidOrderCount && `${member.paidOrderCount} paid`, member.unpaidOrderCount && `${member.unpaidOrderCount} unpaid`, member.customOrderCount && `${member.customOrderCount} custom`].filter(Boolean).join(' · ');
            return (
              <li key={member._id}>
                <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-zibara-cream/5">
                  <input type="checkbox" className="mt-1" checked={isTicked(selection, member._id)} onChange={() => toggle(member._id)} aria-label={`Send to ${member.email}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{name || member.email}</span>
                    {name && <span className="block truncate text-xs">{member.email}</span>}
                    <span className="block truncate text-xs text-zibara-cream/85">{[orders, member.lastOrderAt && `last order ${formatDate(member.lastOrderAt)}`].filter(Boolean).join(' · ') || 'No orders'}</span>
                  </span>
                  <span className="shrink-0"><StatusBadge status={member.consent} /></span>
                </label>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={`${hintClass} py-4 text-center`}>{loading ? 'Loading…' : search ? 'No one matches that search.' : 'No one in these groups can be emailed.'}</p>
      )}
      {members.length < total && (
        <button type="button" disabled={loading} onClick={() => setPage((current) => current + 1)} className="mt-2 py-2 text-xs font-semibold uppercase tracking-wider underline">
          {loading ? 'Loading…' : `Show more (${members.length} of ${total})`}
        </button>
      )}
    </details>
  );
}

/** Any address at all, typed in for this campaign only. */
export function TypedRecipients({ text, onText, confirmed, onConfirmed }: { text: string; onText: (text: string) => void; confirmed: boolean; onConfirmed: (next: boolean) => void }) {
  const { valid, invalid } = parseTypedEmails(text);
  return (
    <details className={cardClass} open={Boolean(text) || undefined} data-testid="typed-recipients">
      <summary className="cursor-pointer text-sm font-semibold">Add email addresses (optional)</summary>
      <p className={`${hintClass} mb-3`}>
        Anyone, whether or not they&apos;re on your list. They get this campaign only, and aren&apos;t added to your newsletter. Anyone who has unsubscribed, bounced or marked you as spam is still left out.
      </p>
      <label className={labelClass} htmlFor="typed-emails">Addresses, one per line or separated by commas</label>
      <textarea id="typed-emails" rows={4} className={inputClass} value={text} onChange={(event) => onText(event.target.value)} placeholder={'ada@example.com\nobi@example.com'} autoCapitalize="none" spellCheck={false} />
      {valid.length > 0 && <p className={hintClass}>{valid.length} {valid.length === 1 ? 'address' : 'addresses'}{valid.length > MAX_TYPED ? `. Only ${MAX_TYPED} can be added to one campaign.` : '.'}</p>}
      {invalid.length > 0 && <p className="mt-1 text-xs font-semibold text-red-300 [overflow-wrap:anywhere]">Not valid, so left out: {invalid.slice(0, 5).join(', ')}{invalid.length > 5 ? ` and ${invalid.length - 5} more` : ''}</p>}
      {valid.length > 0 && (
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={confirmed} onChange={(event) => onConfirmed(event.target.checked)} />
          <span>These people asked to hear from us, or are expecting this email.</span>
        </label>
      )}
    </details>
  );
}
