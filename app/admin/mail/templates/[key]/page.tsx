'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Plus, RotateCcw, Save, Send } from 'lucide-react';
import toast from 'react-hot-toast';
import PageLoadingState from '@/components/PageLoadingState';
import MailPreviewFrame from '@/components/admin/mail/MailPreviewFrame';
import { Toggle, cardClass, dangerButton, hintClass, inputClass, labelClass, mailApi, primaryButton, secondaryButton } from '@/components/admin/mail/shared';

type TemplateDetail = {
  key: string;
  group: string;
  name: string;
  description: string;
  automation: string | null;
  enabled: boolean | null;
  placeholders: string[];
  fields: string[];
  defaults: Record<string, string>;
  content: Record<string, string>;
  customized: boolean;
};

const FIELD_LABELS: Record<string, { label: string; hint?: string; rows?: number }> = {
  subject: { label: 'Subject line' },
  preheader: { label: 'Preview text', hint: 'Shown after the subject in the inbox.' },
  heading: { label: 'Heading', hint: 'A line break makes the two-line stacked title.', rows: 2 },
  body: { label: 'Message', hint: 'Use **bold** and [link text](https://…). Line breaks are kept.', rows: 7 },
  footer: { label: 'Footer message', rows: 3 },
};

export default function MailTemplateEditorPage() {
  const { key } = useParams<{ key: string }>();
  const router = useRouter();
  const [template, setTemplate] = useState<TemplateDetail | null>(null);
  const [content, setContent] = useState<Record<string, string>>({});
  const [previewHtml, setPreviewHtml] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [testEmail, setTestEmail] = useState('');
  const [armedReset, setArmedReset] = useState(false);
  const [missing, setMissing] = useState(false);
  const [activeField, setActiveField] = useState('');

  useEffect(() => {
    mailApi<TemplateDetail>(`/api/admin/mail/templates/${key}`)
      .then(({ data }) => {
        setTemplate(data);
        setContent(data.content);
      })
      .catch((error: Error) => {
        toast.error(error.message);
        setMissing(true);
      });
  }, [key]);

  const editedFields = useCallback(() => {
    if (!template) return {};
    return Object.fromEntries(template.fields.map((field) => [field, content[field] ?? '']));
  }, [content, template]);

  useEffect(() => {
    if (!template) return;
    const timer = window.setTimeout(() => {
      mailApi(`/api/admin/mail/templates/${key}/preview`, { body: editedFields() })
        .then(({ data }) => {
          setPreviewHtml(data.html);
          setPreviewError('');
        })
        .catch((error: Error) => setPreviewError(error.message));
    }, 400);
    return () => window.clearTimeout(timer);
  }, [editedFields, key, template]);

  if (missing) return <p role="alert" className={cardClass}>This template could not be found.</p>;
 if (!template) return <PageLoadingState label="Loading template" />;

  const save = async () => {
    setSaving(true);
    try {
      const { data } = await mailApi(`/api/admin/mail/templates/${key}`, { method: 'PUT', body: editedFields() });
      setContent(data.content);
      setTemplate({ ...template, customized: true });
      toast.success('Template saved');
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    try {
      const { data } = await mailApi(`/api/admin/mail/templates/${key}`, { method: 'DELETE' });
      setContent(data.content);
      setTemplate({ ...template, customized: false });
      setArmedReset(false);
      toast.success('Back to the default wording');
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const sendTest = async () => {
    setSending(true);
    try {
      const { data } = await mailApi(`/api/admin/mail/templates/${key}/test`, { body: { email: testEmail.trim() || undefined, content: editedFields() } });
      toast.success(`Test sent to ${data.sentTo}`);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSending(false);
    }
  };

  const setEnabled = async (enabled: boolean) => {
    try {
      await mailApi('/api/admin/mail/settings', { method: 'PUT', body: { automation: { [template.automation as string]: enabled } } });
      setTemplate({ ...template, enabled });
      toast.success(enabled ? 'This email is on' : 'This email is off');
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  // The heading doesn't take placeholders, so the first field that does is the default target.
  const insertTarget = activeField || template.fields.find((field) => field !== 'heading') || '';
  const insertPlaceholder = (placeholder: string) => {
    setContent({ ...content, [insertTarget]: `${content[insertTarget] ?? ''}{{${placeholder}}}` });
    document.getElementById(`field-${insertTarget}`)?.focus();
  };

  const useInCampaign = async () => {
    try {
      const { data } = await mailApi<{ _id: string }>('/api/admin/mail/campaigns', { body: { fromTemplate: key } });
      router.push(`/admin/mail/campaigns/${data._id}`);
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  return (
    <div className="space-y-4 md:space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <Link href="/admin/mail/templates" className="-my-2 inline-flex items-center gap-1 py-3 text-xs text-zibara-cream/85 hover:text-zibara-cream"><ArrowLeft size={12} /> All templates</Link>
          <h2 className="text-lg font-bold">{template.name}</h2>
          <p className="text-xs text-zibara-cream/85">{template.description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {template.enabled !== null && (
            <span className="mr-1 flex items-center gap-2 text-xs font-semibold">
              {template.enabled ? 'On' : 'Off'} <Toggle label="Send this email automatically" checked={template.enabled} onChange={setEnabled} />
            </span>
          )}
          {template.group === 'starter' && <button onClick={useInCampaign} className={secondaryButton}><Plus size={13} /> Use in a campaign</button>}
 {template.customized && (armedReset ? (
            <button onClick={reset} className={dangerButton}>Yes, reset</button>
 ) : (
            <button onClick={() => setArmedReset(true)} className={secondaryButton}><RotateCcw size={13} /> Reset</button>
 ))}
          <button onClick={save} disabled={saving} className={primaryButton}><Save size={13} /> {saving ? 'Saving…' : 'Save'}</button>
 </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:gap-6">
        <div className="space-y-4">
          <div>
            <p className={labelClass}>Insert a placeholder into {FIELD_LABELS[insertTarget]?.label.toLowerCase()}</p>
 <div className="flex flex-wrap gap-1.5">
              {template.placeholders.map((placeholder) => (
                <button key={placeholder} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => insertPlaceholder(placeholder)} className=" border border-solid border-zibara-cream/15 px-2.5 py-1.5 font-mono text-xs text-zibara-cream/85 hover:border-zibara-cream/30 hover:text-zibara-cream">{`{{${placeholder}}}`}</button>
              ))}
            </div>
          </div>
          {template.fields.map((field) => {
            const meta = FIELD_LABELS[field];
            const focusTarget = field === 'heading' ? undefined : () => setActiveField(field);
            return (
              <div key={field}>
                <label htmlFor={`field-${field}`} className={labelClass}>{meta.label}</label>
 {meta.rows ? (
                  <textarea id={`field-${field}`} rows={meta.rows} className={`${inputClass} leading-relaxed`} onFocus={focusTarget} value={content[field] ?? ''} onChange={(event) => setContent({ ...content, [field]: event.target.value })} />
                ) : (
                  <input id={`field-${field}`} className={inputClass} onFocus={focusTarget} value={content[field] ?? ''} onChange={(event) => setContent({ ...content, [field]: event.target.value })} />
 )}
                {meta.hint && <p className={hintClass}>{meta.hint}</p>}
 </div>
            );
          })}
          <div className="border-t border-zibara-cream/10 pt-4">
            <label htmlFor="test-email" className={labelClass}>Send yourself a test</label>
 <div className="flex flex-col gap-2 min-[420px]:flex-row">
              <input id="test-email" type="email" className={inputClass} placeholder="Leave empty to use your admin email" value={testEmail} onChange={(event) => setTestEmail(event.target.value)} />
              <button onClick={sendTest} disabled={sending} className={secondaryButton}><Send size={13} /> {sending ? '…' : 'Send test'}</button>
 </div>
            <p className={hintClass}>Uses your current edits, saved or not, with sample data.</p>
 </div>
        </div>
        <div className="min-w-0">
          <p className={labelClass}>Preview with sample data</p>
 {previewError && <p role="alert" className="mb-2 bg-orange-900/30 px-3 py-2 text-xs text-orange-200">{previewError}</p>}
          {previewHtml && <MailPreviewFrame html={previewHtml} height={720} />}
        </div>
      </div>
    </div>
  );
}
