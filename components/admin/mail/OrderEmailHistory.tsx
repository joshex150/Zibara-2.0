'use client';

import { useCallback, useEffect, useState } from 'react';
import { Mail, Send } from 'lucide-react';
import toast from 'react-hot-toast';

type HistoryMessage = {
  _id: string;
  templateKey?: string;
  subject?: string;
  to: string;
  status: string;
  deliveryStatus?: string;
  skipReason?: string;
  lastError?: string;
  sentAt?: string;
  createdAt: string;
};

const STATUS_STYLES: Record<string, string> = {
  sent: 'bg-zibara-olive/30 text-[#c8cc8a]',
  queued: 'bg-zibara-gold/15 text-zibara-gold',
  sending: 'bg-zibara-gold/15 text-zibara-gold',
  failed: 'bg-zibara-crimson/25 text-red-300',
  unknown: 'bg-zibara-crimson/25 text-red-300',
  skipped: 'bg-zibara-cream/5 text-zibara-cream/75',
  cancelled: 'bg-zibara-cream/5 text-zibara-cream/75',
};

const statusText = (message: HistoryMessage) => {
  if (message.deliveryStatus === 'bounced') return 'bounced';
  if (message.deliveryStatus === 'complained') return 'marked as spam';
  if (message.deliveryStatus === 'delivered') return 'delivered';
  if (message.status === 'unknown') return 'unconfirmed';
  return message.status;
};

// Shown on an order's detail panel, so "did they get the email?" can be answered
// without leaving the order.
export default function OrderEmailHistory({ apiBase, refreshKey, canResend, onResent }: {
  apiBase: string;
  refreshKey?: unknown;
  canResend: boolean;
  onResent?: () => void;
}) {
  const [messages, setMessages] = useState<HistoryMessage[] | null>(null);
  const [resending, setResending] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`${apiBase}/emails`);
      const result = await response.json();
      if (!result.success) throw new Error(result.error);
      setMessages(result.data.messages);
    } catch {
      setMessages([]);
    }
  }, [apiBase]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  const resend = async () => {
    setResending(true);
    try {
      const response = await fetch(apiBase, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resendEmail: true }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || 'Could not resend the email.');
      toast.success('Email queued');
      await load();
      onResent?.();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setResending(false);
    }
  };

  return (
    <div data-testid="order-email-history">
      <div className="mb-1 flex items-center justify-between md:mb-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-zibara-cream md:text-base"><Mail size={14} /> Emails</h3>
        {canResend && (
          <button onClick={resend} disabled={resending} className="flex items-center gap-1 text-xs font-semibold text-zibara-cream hover:underline disabled:opacity-40">
            <Send size={12} /> {resending ? 'Sending…' : 'Resend status email'}
          </button>
        )}
      </div>
      {messages === null ? (
        <p className="text-xs text-zibara-cream/55">Loading…</p>
      ) : messages.length === 0 ? (
        <p className="text-xs text-zibara-cream/55">No emails for this order yet.</p>
      ) : (
        <ul className="space-y-1.5">
          {messages.map((message) => (
            <li key={message._id} className=" bg-zibara-cream/5 p-2 text-xs">
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0 truncate font-medium text-zibara-cream">{message.subject || message.templateKey}</span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${STATUS_STYLES[message.status] || STATUS_STYLES.skipped}`}>{statusText(message)}</span>
              </div>
              <p className="mt-0.5 text-zibara-cream/55">
                {new Date(message.sentAt || message.createdAt).toLocaleString()} · {message.to}
              </p>
              {(message.skipReason || message.lastError) && <p className="mt-0.5 text-zibara-cream/55">{message.skipReason || message.lastError}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
