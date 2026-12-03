'use client';

import { useEffect, useState } from 'react';
import { Eye, EyeOff, X } from 'lucide-react';
import toast from 'react-hot-toast';
import MailPreviewFrame from '@/components/admin/mail/MailPreviewFrame';

export type StatusChangeResult = {
  notify: boolean;
  resendEmail?: boolean;
  statusNote?: string;
  tracking?: { carrier?: string; number?: string; url?: string };
};

type EmailInfo = {
  hasTemplate: boolean;
  to?: string;
  defaultSend: boolean;
  reason?: string;
  alreadyEmailedAt?: string | null;
};

const inputClass = 'w-full px-3 py-2 bg-zibara-cream/10 border-2 border-zibara-cream/10  text-sm focus:outline-none focus:border-zibara-cream/30 transition-colors';

// A status change is hard to take back once the customer has been emailed, so
// the dropdown asks first instead of saving the moment it changes.
export default function StatusChangeDialog({
  title,
  status,
  statusLabel,
  apiBase,
  initialTracking,
  showTracking,
  saving,
  onCancel,
  onConfirm,
}: {
  title: string;
  status: string;
  statusLabel: string;
  /** e.g. /api/admin/orders/<id> */
  apiBase: string;
  initialTracking?: { carrier?: string; number?: string; url?: string };
  showTracking: boolean;
  saving: boolean;
  onCancel: () => void;
  onConfirm: (result: StatusChangeResult) => void;
}) {
  const [info, setInfo] = useState<EmailInfo | null>(null);
  const [send, setSend] = useState(false);
  const [note, setNote] = useState('');
  const [tracking, setTracking] = useState({
    carrier: initialTracking?.carrier || '',
    number: initialTracking?.number || '',
    url: initialTracking?.url || '',
  });
  const [previewHtml, setPreviewHtml] = useState('');
  const [previewing, setPreviewing] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(`${apiBase}/emails?status=${encodeURIComponent(status)}`)
      .then((response) => response.json())
      .then((result) => {
        if (!active) return;
        if (!result.success) throw new Error(result.error || 'Could not load email details.');
        setInfo(result.data);
        // Asking twice is a deliberate choice, so a repeat starts unticked.
        setSend(result.data.defaultSend && !result.data.alreadyEmailedAt);
      })
      .catch((error: Error) => {
        if (!active) return;
        toast.error(error.message);
        setInfo({ hasTemplate: false, defaultSend: false, reason: 'Email details could not be loaded, so no email will be sent.' });
      });
    return () => { active = false; };
  }, [apiBase, status]);

  const trackingValue = showTracking && (tracking.carrier || tracking.number || tracking.url) ? tracking : undefined;

  const togglePreview = async () => {
    if (previewHtml) {
      setPreviewHtml('');
      return;
    }
    setPreviewing(true);
    try {
      const response = await fetch(`${apiBase}/email-preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, note: note || undefined, tracking: trackingValue }),
      });
      const result = await response.json();
      if (!result.success) throw new Error(result.error || 'Could not build the preview.');
      setPreviewHtml(result.data.html);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setPreviewing(false);
    }
  };

  const confirm = () => onConfirm({
    notify: send,
    ...(send && info?.alreadyEmailedAt ? { resendEmail: true } : {}),
    ...(send && note.trim() ? { statusNote: note.trim() } : {}),
    ...(trackingValue ? { tracking: trackingValue } : {}),
  });

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-zibara-black/80 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-zibara-deep text-zibara-cream shadow-xl">
        <div className="flex items-center justify-between border-b-2 border-zibara-cream/10 px-5 py-4">
          <h2 className="text-sm font-bold uppercase tracking-[0.15em]">{title}</h2>
          <button onClick={onCancel} aria-label="Close" className="text-zibara-cream/60 hover:text-zibara-cream"><X size={18} /></button>
        </div>

        <div className="space-y-4 px-5 py-4 text-sm">
          {!info ? (
            <p className="text-zibara-cream/60">Checking email details…</p>
          ) : !info.hasTemplate ? (
            <p className="text-zibara-cream/70">The status will change to <strong>{statusLabel}</strong>. There is no customer email for this status.</p>
          ) : (
            <>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-0.5" checked={send} onChange={(event) => setSend(event.target.checked)} aria-label="Email the customer" />
                <span>
                  {info.alreadyEmailedAt ? 'Send this email again' : 'Email the customer'}
                  {info.to && <span className="block text-xs text-zibara-cream/60">to {info.to}</span>}
                  {info.alreadyEmailedAt && <span className="block text-xs text-zibara-cream/60">Already emailed on {new Date(info.alreadyEmailedAt).toLocaleString()}</span>}
                  {!send && !info.alreadyEmailedAt && info.reason && <span className="block text-xs text-zibara-cream/60">Off by default: {info.reason}</span>}
                </span>
              </label>

              {send && (
                <label className="block">
                  <span className="mb-1 block text-xs font-bold uppercase tracking-wider text-zibara-cream/70">Note to customer (optional)</span>
                  <textarea rows={2} className={inputClass} value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} />
 </label>
              )}
            </>
          )}

          {showTracking && (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-xs font-bold uppercase tracking-wider text-zibara-cream/70">Tracking (optional)</legend>
              <div className="grid grid-cols-2 gap-2">
                <input aria-label="Carrier" placeholder="Carrier" className={inputClass} value={tracking.carrier} onChange={(event) => setTracking({ ...tracking, carrier: event.target.value })} />
 <input aria-label="Tracking number" placeholder="Tracking number" className={inputClass} value={tracking.number} onChange={(event) => setTracking({ ...tracking, number: event.target.value })} />
 </div>
              <input aria-label="Tracking link" placeholder="Tracking link (https://…)" className={inputClass} value={tracking.url} onChange={(event) => setTracking({ ...tracking, url: event.target.value })} />
 </fieldset>
          )}

          {previewHtml && <MailPreviewFrame html={previewHtml} height={420} />}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-zibara-cream/10 px-5 py-4">
          {info?.hasTemplate ? (
            <button onClick={togglePreview} disabled={previewing} className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zibara-cream/70 hover:text-zibara-cream disabled:opacity-40">
              {previewHtml ? <EyeOff size={12} /> : <Eye size={12} />}
              {previewHtml ? 'Hide preview' : previewing ? 'Loading…' : 'Preview email'}
            </button>
          ) : <span />}
          <div className="flex gap-2">
            <button onClick={onCancel} className=" border border-zibara-cream/15 px-4 py-2 text-xs font-semibold uppercase tracking-wider hover:border-zibara-cream/30">Cancel</button>
            <button onClick={confirm} disabled={saving || !info} className=" bg-zibara-crimson px-5 py-2 text-xs font-bold uppercase tracking-wider text-zibara-cream hover:bg-zibara-blood disabled:opacity-40">
              {saving ? 'Saving…' : 'Update order'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
