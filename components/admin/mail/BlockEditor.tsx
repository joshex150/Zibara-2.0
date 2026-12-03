'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp, Trash2, Upload } from 'lucide-react';
import toast from 'react-hot-toast';
import { IMAGE_ACCEPT, uploadImage } from '@/lib/clientUpload';
import { hintClass, inputClass, labelClass, mailApi, secondaryButton, smallButton } from '@/components/admin/mail/shared';

export type EditorBlock = Record<string, any> & { type: string };

const NEW_BLOCKS: Array<{ label: string; block: EditorBlock }> = [
  { label: 'Heading', block: { type: 'heading', text: 'New heading' } },
  { label: 'Text', block: { type: 'text', text: 'Write something here.' } },
  { label: 'Image', block: { type: 'image', url: '', alt: '' } },
  { label: 'Button', block: { type: 'button', label: 'Shop now', url: '/shop' } },
  { label: 'Product', block: { type: 'product', name: '', url: '', image: '' } },
  { label: 'Coupon', block: { type: 'coupon', code: '', text: 'Use this code at checkout' } },
  { label: 'Divider', block: { type: 'divider' } },
];

const BLOCK_NAMES: Record<string, string> = { heading: 'Heading', text: 'Text', image: 'Image', button: 'Button', product: 'Product', coupon: 'Coupon', divider: 'Divider' };

function ImageField({ value, onChange }: { value: string; onChange: (url: string) => void }) {
  const [uploading, setUploading] = useState(false);
  const upload = async (file?: File) => {
    if (!file) return;
    setUploading(true);
    try {
      onChange(await uploadImage(file));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setUploading(false);
    }
  };
  return (
    <div>
      <label className={labelClass}>Image</label>
 <div className="flex flex-col gap-2 min-[420px]:flex-row">
        <input aria-label="Image link" className={inputClass} placeholder="https://…" value={value || ''} onChange={(event) => onChange(event.target.value)} />
        <label className={`${secondaryButton} cursor-pointer`}>
          <Upload size={13} /> {uploading ? 'Uploading…' : 'Upload'}
          <input type="file" className="hidden" accept={IMAGE_ACCEPT} disabled={uploading} onChange={(event) => upload(event.target.files?.[0])} />
        </label>
      </div>
    </div>
  );
}

function ProductPicker({ block, onChange }: { block: EditorBlock; onChange: (patch: Partial<EditorBlock>) => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);

  const search = async () => {
    setSearching(true);
    try {
      const { data } = await mailApi<any[]>(`/api/products?limit=8${query.trim() ? `&q=${encodeURIComponent(query.trim())}` : ''}`);
      setResults(data);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="space-y-2">
      {block.name ? (
        <p className="text-sm">Chosen: <strong>{block.name}</strong></p>
      ) : (
        <p className="text-xs text-zibara-cream/85">Search for a product to feature. Prices are left out, because customers shop in different currencies.</p>
      )}
      <div className="flex gap-2">
        <input
          aria-label="Search products"
          className={inputClass}
 placeholder="Search products"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void search(); } }}
        />
        <button type="button" onClick={search} disabled={searching} className={secondaryButton}>{searching ? '…' : 'Search'}</button>
 </div>
      {results.length > 0 && (
        <ul className="max-h-48 divide-y divide-zibara-cream/5 overflow-y-auto bg-zibara-cream/5">
          {results.map((product) => (
            <li key={product._id}>
              <button
                type="button"
                className="w-full px-3 py-2 text-left text-sm hover:bg-zibara-cream/10"
                onClick={() => {
                  onChange({ productId: product._id, name: product.name, image: product.images?.[0] || '', url: `/product/${product._id}` });
                  setResults([]);
                }}
              >
                {product.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function BlockEditor({ blocks, onChange }: { blocks: EditorBlock[]; onChange: (blocks: EditorBlock[]) => void }) {
  const update = (index: number, patch: Partial<EditorBlock>) => onChange(blocks.map((block, position) => (position === index ? { ...block, ...patch } : block)));
  const remove = (index: number) => onChange(blocks.filter((_, position) => position !== index));
  const move = (index: number, by: number) => {
    const next = [...blocks];
    const [block] = next.splice(index, 1);
    next.splice(index + by, 0, block);
    onChange(next);
  };

  return (
    <div className="space-y-3">
      {blocks.length === 0 && <p className=" bg-zibara-cream/5 p-4 text-center text-sm text-zibara-cream/85">This email is empty. Add a block below.</p>}
      {blocks.map((block, index) => (
        <div key={index} className=" border border-zibara-cream/10 bg-zibara-cream/5 p-3" data-testid={`block-${block.type}`}>
          <div className="-mr-1 -mt-1 mb-1 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zibara-cream/85">{BLOCK_NAMES[block.type] || block.type}</span>
            <div className="flex gap-1">
              <button type="button" aria-label={`Move ${BLOCK_NAMES[block.type]} up`} disabled={index === 0} onClick={() => move(index, -1)} className="p-2 text-zibara-cream/85 hover:text-zibara-cream disabled:opacity-25"><ArrowUp size={14} /></button>
              <button type="button" aria-label={`Move ${BLOCK_NAMES[block.type]} down`} disabled={index === blocks.length - 1} onClick={() => move(index, 1)} className="p-2 text-zibara-cream/85 hover:text-zibara-cream disabled:opacity-25"><ArrowDown size={14} /></button>
              <button type="button" aria-label={`Remove ${BLOCK_NAMES[block.type]}`} onClick={() => remove(index)} className="p-2 text-zibara-cream/85 hover:text-red-300"><Trash2 size={14} /></button>
            </div>
          </div>
          {block.type === 'heading' && (
            <textarea aria-label="Heading text" rows={2} className={inputClass} value={block.text || ''} onChange={(event) => update(index, { text: event.target.value })} />
 )}
          {block.type === 'text' && (
            <>
              <textarea aria-label="Text" rows={4} className={`${inputClass} leading-relaxed`} value={block.text || ''} onChange={(event) => update(index, { text: event.target.value })} />
              <p className={hintClass}>Use **bold** and [link text](https://…). Line breaks are kept.</p>
 </>
          )}
          {block.type === 'image' && (
            <div className="space-y-2">
              <ImageField value={block.url} onChange={(url) => update(index, { url })} />
              <input aria-label="Image description" className={inputClass} placeholder="Description (shown if images are off)" value={block.alt || ''} onChange={(event) => update(index, { alt: event.target.value })} />
              <input aria-label="Image link target" className={inputClass} placeholder="Link when clicked (optional)" value={block.link || ''} onChange={(event) => update(index, { link: event.target.value || undefined })} />
            </div>
          )}
          {block.type === 'button' && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input aria-label="Button label" className={inputClass} placeholder="Button text" value={block.label || ''} onChange={(event) => update(index, { label: event.target.value })} />
              <input aria-label="Button link" className={inputClass} placeholder="/shop or https://…" value={block.url || ''} onChange={(event) => update(index, { url: event.target.value })} />
            </div>
          )}
          {block.type === 'coupon' && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input aria-label="Coupon code" className={inputClass} placeholder="CODE" value={block.code || ''} onChange={(event) => update(index, { code: event.target.value.toUpperCase() })} />
              <input aria-label="Coupon note" className={inputClass} placeholder="Short note" value={block.text || ''} onChange={(event) => update(index, { text: event.target.value })} />
            </div>
          )}
          {block.type === 'product' && <ProductPicker block={block} onChange={(patch) => update(index, patch)} />}
        </div>
      ))}
      <div className="flex flex-wrap gap-1.5" aria-label="Add a block">
        {NEW_BLOCKS.map(({ label, block }) => (
          <button key={label} type="button" onClick={() => onChange([...blocks, { ...block }])} className={smallButton}>+ {label}</button>
 ))}
      </div>
    </div>
  );
}
