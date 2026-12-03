'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Laptop, RefreshCw, Save, Send, Smartphone, Trash2, TriangleAlert } from 'lucide-react';
import toast from 'react-hot-toast';
import BlockEditor, { type EditorBlock } from '@/components/admin/mail/BlockEditor';
import MailPreviewFrame from '@/components/admin/mail/MailPreviewFrame';
import { MemberPicker, TypedRecipients, parseTypedEmails, type AudienceSelection } from '@/components/admin/mail/AudiencePicker';
import { cardClass, dangerButton, formatDate, formatNumber, hintClass, inputClass, labelClass, mailApi, primaryButton, secondaryButton, sectionTitle } from '@/components/admin/mail/shared';

const STEPS = ['Content', 'Audience', 'Review'];

const SEGMENTS = [
  { value: 'newsletter', label: 'Newsletter subscribers', hint: 'People who opted in.' },
  { value: 'buyers', label: 'Customers', hint: 'Everyone with a paid order, even if they never joined the newsletter.' },
  { value: 'custom', label: 'Custom order customers', hint: 'Everyone who requested a custom piece.' },
  { value: 'abandoned', label: 'Abandoned checkouts', hint: 'Started a checkout but never paid, and never agreed to marketing. Use with care.' },
];

type AudienceCount = {
  eligible: number;
  optedIn: number;
  buyerOnly: number;
  noConsent: number;
  typedIn: number;
  excluded: { unsubscribed: number; bounced: number; complained: number; invalid: number; pending: number };
};

const PLACEHOLDERS = ['{{firstName|there}}', '{{lastName}}', '{{email}}'];

// datetime-local works in local time with no zone, so this formats it the same way.
const toLocalInput = (value?: string) => {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

export default function CampaignWizard({ campaign, onChanged }: { campaign: any; onChanged: (campaign: any) => void }) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [name, setName] = useState<string>(campaign.name || '');
  const [subject, setSubject] = useState<string>(campaign.subject || '');
  const [preheader, setPreheader] = useState<string>(campaign.preheader || '');
  const [footer, setFooter] = useState<string>(campaign.footer || '');
  const [blocks, setBlocks] = useState<EditorBlock[]>(campaign.blocks || []);
  const [audience, setAudience] = useState<any>({ segments: ['newsletter'], ...(campaign.audience || {}) });
  const [tagsText, setTagsText] = useState<string>((campaign.audience?.tags || []).join(', '));
  const [selection, setSelection] = useState<AudienceSelection | undefined>(campaign.audience?.selection);
  const [typedText, setTypedText] = useState<string>((campaign.audience?.extraEmails || []).join('\n'));
  const [typedConfirmed, setTypedConfirmed] = useState<boolean>(Boolean(campaign.audience?.extraEmailsConfirmed));
  const [count, setCount] = useState<AudienceCount | null>(null);
  const [saving, setSaving] = useState(false);
  const [previewHtml, setPreviewHtml] = useState('');
  const [previewSubject, setPreviewSubject] = useState('');
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [testEmail, setTestEmail] = useState('');
  const [sendingTest, setSendingTest] = useState(false);
  const [schedule, setSchedule] = useState(Boolean(campaign.scheduledAt));
  const [scheduledAt, setScheduledAt] = useState(toLocalInput(campaign.scheduledAt));
  const [confirmText, setConfirmText] = useState('');
  const [starting, setStarting] = useState(false);
  const [postalAddressSet, setPostalAddressSet] = useState(true);
  const [armedDelete, setArmedDelete] = useState(false);

  // The groups and filters alone, which is what the people picker lists.
  const groupPayload = useMemo(() => {
    const clean: Record<string, unknown> = { segments: audience.segments || [] };
    const tags = tagsText.split(',').map((tag) => tag.trim()).filter(Boolean);
    if (tags.length) clean.tags = tags;
    if (audience.country?.trim()) clean.country = audience.country.trim();
    if (Number(audience.minOrders) > 0) clean.minOrders = Number(audience.minOrders);
    if (audience.lastOrderFrom) clean.lastOrderFrom = audience.lastOrderFrom;
    if (audience.lastOrderTo) clean.lastOrderTo = audience.lastOrderTo;
    return clean;
  }, [audience, tagsText]);
  const typedEmails = useMemo(() => parseTypedEmails(typedText).valid.slice(0, 500), [typedText]);
  const hasAudience = Boolean(audience.segments?.length) || typedEmails.length > 0;

  const audiencePayload = useCallback(() => {
    const clean: Record<string, unknown> = { ...groupPayload };
    if (selection && audience.segments?.length) clean.selection = selection;
    if (typedEmails.length) {
      clean.extraEmails = typedEmails;
      clean.extraEmailsConfirmed = typedConfirmed;
    }
    return clean;
  }, [audience.segments, groupPayload, selection, typedConfirmed, typedEmails]);

  const save = useCallback(async (quiet = false) => {
    setSaving(true);
    try {
      const { data } = await mailApi(`/api/admin/mail/campaigns/${campaign._id}`, {
        method: 'PUT',
        body: { name: name.trim() || 'Untitled campaign', subject, preheader, footer, blocks, audience: audiencePayload() },
      });
      onChanged(data);
      if (!quiet) toast.success('Saved');
      return true;
    } catch (error) {
      toast.error((error as Error).message);
      return false;
    } finally {
      setSaving(false);
    }
  }, [audiencePayload, blocks, campaign._id, footer, name, onChanged, preheader, subject]);

  const goTo = async (next: number) => {
    if (await save(true)) setStep(next);
  };

  const refreshCount = useCallback(async (sync = false) => {
    if (!hasAudience) {
      setCount(null);
      return null;
    }
    try {
      const { data } = await mailApi<AudienceCount>('/api/admin/mail/audience/count', { body: { audience: audiencePayload(), sync } });
      setCount(data);
      return data;
    } catch (error) {
      toast.error((error as Error).message);
      return null;
    }
  }, [audiencePayload, hasAudience]);

  useEffect(() => {
    if (step === 0) return;
    const timer = window.setTimeout(() => { void refreshCount(step === 2); }, 300);
    return () => window.clearTimeout(timer);
  }, [refreshCount, step]);

  useEffect(() => {
    if (step !== 2) return;
    let active = true;
    mailApi('/api/admin/mail/campaigns/preview', { body: { subject, preheader, footer, blocks } })
      .then(({ data }) => {
        if (!active) return;
        setPreviewHtml(data.html);
        setPreviewSubject(data.subject);
      })
      .catch((error: Error) => toast.error(error.message));
    mailApi('/api/admin/mail/overview')
      .then(({ data }) => { if (active) setPostalAddressSet(Boolean(data.health.postalAddress)); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [blocks, footer, preheader, step, subject]);

  const toggleSegment = (value: string) => {
    const current: string[] = audience.segments || [];
    setAudience({ ...audience, segments: current.includes(value) ? current.filter((item) => item !== value) : [...current, value] });
  };

  const sendTest = async () => {
    setSendingTest(true);
    try {
      const { data } = await mailApi('/api/admin/mail/campaigns/preview?send=1', { body: { subject, preheader, footer, blocks, email: testEmail.trim() || undefined } });
      toast.success(`Test sent to ${data.sentTo}`);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSendingTest(false);
    }
  };

  const start = async () => {
    if (!(await save(true))) return;
    setStarting(true);
    try {
      const body: Record<string, unknown> = { confirmCount: Number(confirmText) };
      if (schedule) body.scheduledAt = new Date(scheduledAt).toISOString();
      const { data } = await mailApi(`/api/admin/mail/campaigns/${campaign._id}/start`, { body });
      toast.success(schedule ? 'Campaign scheduled' : 'Sending started');
      onChanged({ ...campaign, ...data });
    } catch (error) {
      const failure = error as Error & { code?: string };
      toast.error(failure.message);
      if (failure.code === 'COUNT_CHANGED') {
        setConfirmText('');
        await refreshCount(true);
      }
    } finally {
      setStarting(false);
    }
  };

  const unschedule = async () => {
    try {
      const { data } = await mailApi(`/api/admin/mail/campaigns/${campaign._id}/cancel`, { body: {} });
      toast.success('Back to draft');
      onChanged(data);
      setSchedule(false);
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const removeDraft = async () => {
    try {
      await mailApi(`/api/admin/mail/campaigns/${campaign._id}`, { method: 'DELETE' });
      toast.success('Draft deleted');
      router.push('/admin/mail/campaigns');
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const contentReady = subject.trim() && blocks.length > 0;
  const typedUnconfirmed = typedEmails.length > 0 && !typedConfirmed;
  const confirmed = count !== null && count.eligible > 0 && confirmText.trim() === String(count.eligible) && !typedUnconfirmed;
  const scheduleValid = !schedule || (scheduledAt && new Date(scheduledAt).getTime() > Date.now());

  return (
    <div className="space-y-4 md:space-y-5" data-testid="campaign-wizard">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/admin/mail/campaigns" className="-my-2 inline-flex items-center gap-1 py-3 text-xs text-zibara-cream/85 hover:text-zibara-cream"><ArrowLeft size={12} /> All campaigns</Link>
        <div className="flex items-center gap-2">
          {campaign.status === 'draft' && (armedDelete ? (
            <button onClick={removeDraft} className={`${dangerButton} px-3`}>Yes, delete</button>
          ) : (
            <button onClick={() => setArmedDelete(true)} aria-label="Delete draft" className={secondaryButton}><Trash2 size={13} /></button>
 ))}
          <button onClick={() => save()} disabled={saving} className={secondaryButton}><Save size={13} /> {saving ? 'Saving…' : 'Save draft'}</button>
 </div>
      </div>

      {campaign.status === 'scheduled' && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-sky-900/30 px-4 py-3 text-sm text-sky-200" role="status">
          <span>Scheduled to send {formatDate(campaign.scheduledAt)}. You can still make changes until then.</span>
          <button onClick={unschedule} className="font-semibold underline">Cancel the schedule</button>
        </div>
      )}

      <ol className="flex gap-1">
        {STEPS.map((label, index) => (
          <li key={label} className="flex-1">
            <button
              onClick={() => { if (index !== step) void goTo(index); }}
              aria-current={index === step ? 'step' : undefined}
              className={`w-full whitespace-nowrap border-b-2 py-3 text-left text-[11px] font-semibold uppercase tracking-wider transition-colors md:text-xs ${index === step ? 'border-zibara-cream/50 text-zibara-cream' : index < step ? 'border-zibara-cream/25 text-zibara-cream/85' : 'border-zibara-cream/10 text-zibara-cream/85'}`}
            >
              {index + 1}. {label}
            </button>
          </li>
        ))}
      </ol>

      {step === 0 && (
        <section className="space-y-4">
          <div>
            <label htmlFor="campaign-name" className={labelClass}>Campaign name (only you see this)</label>
 <input id="campaign-name" className={inputClass} value={name} onChange={(event) => setName(event.target.value)} />
 </div>
          <div>
            <label htmlFor="campaign-subject" className={labelClass}>Subject line</label>
 <input id="campaign-subject" className={inputClass} maxLength={300} value={subject} onChange={(event) => setSubject(event.target.value)} />
 <div className="mt-1.5 flex flex-wrap gap-1.5">
              {PLACEHOLDERS.map((placeholder) => (
                <button key={placeholder} type="button" onClick={() => setSubject((current) => current + placeholder)} className=" border border-solid border-zibara-cream/15 px-2.5 py-1.5 font-mono text-xs text-zibara-cream/85 hover:border-zibara-cream/30 hover:text-zibara-cream">{placeholder}</button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor="campaign-preheader" className={labelClass}>Preview text (shown after the subject in the inbox)</label>
 <input id="campaign-preheader" className={inputClass} maxLength={300} value={preheader} onChange={(event) => setPreheader(event.target.value)} />
 </div>
          <div>
            <p className={labelClass}>Email content</p>
 <BlockEditor blocks={blocks} onChange={setBlocks} />
            <p className={`${hintClass} mt-2`}>A heading as the first block becomes the big title. Personalize text with {'{{firstName|there}}'}. An unsubscribe link is always added at the bottom.</p>
          </div>
          <div>
            <label htmlFor="campaign-footer" className={labelClass}>Footer message</label>
 <textarea id="campaign-footer" rows={2} className={inputClass} maxLength={2000} value={footer} onChange={(event) => setFooter(event.target.value)} />
 </div>
          <div className="flex justify-end">
            <button onClick={() => goTo(1)} disabled={saving} className={primaryButton}>Next: Audience</button>
 </div>
        </section>
      )}

      {step === 1 && (
        <section className="space-y-4">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="space-y-4">
              <fieldset>
                <legend className={labelClass}>Who should get this?</legend>
 <div className="space-y-2">
                  {SEGMENTS.map((segment) => (
                    <label key={segment.value} className={`flex cursor-pointer items-start gap-3  border p-3 transition-colors ${audience.segments?.includes(segment.value) ? 'border-zibara-cream/35 bg-zibara-cream/5' : 'border-zibara-cream/10 bg-zibara-cream/5'}`}>
                      <input type="checkbox" className="mt-0.5" checked={Boolean(audience.segments?.includes(segment.value))} onChange={() => toggleSegment(segment.value)} />
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold">{segment.label}</span>
                        <span className="block text-xs text-zibara-cream/85">{segment.hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <details className={cardClass}>
 <summary className="cursor-pointer text-sm font-semibold">Narrow it down (optional)</summary>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div><label className={labelClass} htmlFor="aud-tags">Tags (comma separated)</label><input id="aud-tags" className={inputClass} value={tagsText} onChange={(event) => setTagsText(event.target.value)} /></div>
 <div><label className={labelClass} htmlFor="aud-country">Country</label><input id="aud-country" className={inputClass} value={audience.country || ''} onChange={(event) => setAudience({ ...audience, country: event.target.value })} /></div>
 <div><label className={labelClass} htmlFor="aud-min">At least this many paid orders</label><input id="aud-min" type="number" min={0} className={inputClass} value={audience.minOrders || ''} onChange={(event) => setAudience({ ...audience, minOrders: event.target.value })} /></div>
 <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 min-[360px]:gap-2">
                    <div><label className={labelClass} htmlFor="aud-from">Last order from</label><input id="aud-from" type="date" className={inputClass} value={audience.lastOrderFrom || ''} onChange={(event) => setAudience({ ...audience, lastOrderFrom: event.target.value })} /></div>
 <div><label className={labelClass} htmlFor="aud-to">to</label><input id="aud-to" type="date" className={inputClass} value={audience.lastOrderTo || ''} onChange={(event) => setAudience({ ...audience, lastOrderTo: event.target.value })} /></div>
 </div>
                </div>
              </details>
              {Boolean(audience.segments?.length) && <MemberPicker groups={groupPayload} selection={selection} onChange={setSelection} />}
              <TypedRecipients text={typedText} onText={setTypedText} confirmed={typedConfirmed} onConfirmed={setTypedConfirmed} />
            </div>
            <aside className={`${cardClass} self-start`} data-testid="audience-count">
              <h3 className={sectionTitle}>This will reach</h3>
 {!hasAudience ? (
                <p className="text-sm text-zibara-cream/85">Choose at least one group, or add email addresses.</p>
              ) : count ? (
                <>
                  <p className="text-3xl font-bold" data-testid="audience-eligible">{formatNumber(count.eligible)}</p>
                  <ul className="mt-3 space-y-1 text-xs text-zibara-cream/85">
                    <li>{formatNumber(count.optedIn)} opted in</li>
                    <li>{formatNumber(count.buyerOnly)} buyer only (never ticked a box)</li>
                    {count.noConsent > 0 && <li className="font-semibold text-orange-200">{formatNumber(count.noConsent)} never agreed to marketing</li>}
                    {count.typedIn > 0 && <li>{formatNumber(count.typedIn)} added by address</li>}
                    {selection && Boolean(audience.segments?.length) && <li>People picked by hand</li>}
                  </ul>
                  {Object.values(count.excluded).some(Boolean) && (
                    <p className="mt-3 border-t border-zibara-cream/10 pt-2 text-xs text-zibara-cream/85">
                      Left out: {[
                        count.excluded.unsubscribed && `${formatNumber(count.excluded.unsubscribed)} unsubscribed`,
                        count.excluded.bounced && `${formatNumber(count.excluded.bounced)} bounced`,
                        count.excluded.complained && `${formatNumber(count.excluded.complained)} marked as spam`,
                        count.excluded.invalid && `${formatNumber(count.excluded.invalid)} invalid`,
                        count.excluded.pending && `${formatNumber(count.excluded.pending)} unconfirmed`,
                      ].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  <button type="button" onClick={() => refreshCount(true)} className="-mb-2 mt-1 inline-flex items-center gap-1 py-2 text-xs underline"><RefreshCw size={11} /> Include the newest orders</button>
                </>
              ) : (
                <p className="text-sm text-zibara-cream/85">Counting…</p>
              )}
            </aside>
          </div>
          <div className="flex justify-between">
            <button onClick={() => goTo(0)} className={secondaryButton}>Back</button>
 <button onClick={() => goTo(2)} disabled={saving || !hasAudience} className={primaryButton}>Next: Review</button>
 </div>
        </section>
      )}

      {step === 2 && (
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="min-w-0 truncate text-sm"><span className="font-semibold">Subject:</span> {previewSubject}</p>
              <div className="flex shrink-0 gap-1">
                <button aria-label="Desktop preview" aria-pressed={device === 'desktop'} onClick={() => setDevice('desktop')} className={` p-2 ${device === 'desktop' ? 'bg-zibara-crimson text-zibara-cream' : 'text-zibara-cream/85'}`}><Laptop size={15} /></button>
                <button aria-label="Mobile preview" aria-pressed={device === 'mobile'} onClick={() => setDevice('mobile')} className={` p-2 ${device === 'mobile' ? 'bg-zibara-crimson text-zibara-cream' : 'text-zibara-cream/85'}`}><Smartphone size={15} /></button>
              </div>
            </div>
            {previewHtml && <MailPreviewFrame html={previewHtml} width={device === 'mobile' ? 375 : 640} height={680} />}
          </div>
          <aside className="space-y-4">
            <div className={cardClass}>
 <h3 className={sectionTitle}>Send yourself a test</h3>
 <div className="flex flex-col gap-2 min-[420px]:flex-row lg:flex-col xl:flex-row">
                <input aria-label="Test email address" type="email" className={inputClass} placeholder="Your email" value={testEmail} onChange={(event) => setTestEmail(event.target.value)} />
                <button onClick={sendTest} disabled={sendingTest || !contentReady} className={secondaryButton}><Send size={13} /> {sendingTest ? '…' : 'Test'}</button>
 </div>
              <p className={hintClass}>Leave empty to send to your own admin email.</p>
 </div>

            <div className={cardClass}>
 <h3 className={sectionTitle}>Ready to send</h3>
 {!contentReady && <p className="mb-2 flex items-start gap-1.5 text-xs text-orange-200"><TriangleAlert size={13} className="mt-0.5 shrink-0" /> Add a subject and some content first.</p>}
              {!postalAddressSet && <p className="mb-2 flex items-start gap-1.5 text-xs text-orange-200"><TriangleAlert size={13} className="mt-0.5 shrink-0" /> <span>No postal address set, which US law requires in marketing emails. <Link href="/admin/mail/settings" className="underline">Add one</Link>.</span></p>}
              {count && <p className="mb-3 text-sm">This goes to <strong data-testid="review-count">{formatNumber(count.eligible)}</strong> {count.eligible === 1 ? 'person' : 'people'}.</p>}
              {typedUnconfirmed && <p className="mb-2 flex items-start gap-1.5 text-xs text-orange-200"><TriangleAlert size={13} className="mt-0.5 shrink-0" /> <span>Go back to Audience and confirm the people you added by address expect this email.</span></p>}
              <label className="mb-3 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={schedule} onChange={(event) => setSchedule(event.target.checked)} /> Schedule for later
              </label>
              {schedule && <input aria-label="Send date and time" type="datetime-local" className={`${inputClass} mb-3`} value={scheduledAt} onChange={(event) => setScheduledAt(event.target.value)} />}
              {count && count.eligible > 0 && (
                <>
                  <label htmlFor="confirm-count" className={labelClass}>Type {count.eligible} to confirm</label>
 <input id="confirm-count" inputMode="numeric" className={`${inputClass} mb-3`} value={confirmText} onChange={(event) => setConfirmText(event.target.value)} autoComplete="off" />
                </>
              )}
              <button onClick={start} disabled={starting || !confirmed || !contentReady || !scheduleValid} className={`${primaryButton} w-full`}>
                {starting ? 'Starting…' : schedule ? 'Schedule campaign' : 'Send campaign'}
              </button>
              {count?.eligible === 0 && <p className="mt-2 text-xs text-orange-200">No one in this audience can be emailed right now.</p>}
            </div>
            <button onClick={() => goTo(1)} className={secondaryButton}>Back</button>
 </aside>
        </section>
      )}
    </div>
  );
}
