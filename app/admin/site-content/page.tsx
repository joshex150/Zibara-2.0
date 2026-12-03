'use client';

import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Save, Upload } from 'lucide-react';
import BrandLoader from '@/components/BrandLoader';
import toast from 'react-hot-toast';
import { uploadImage, IMAGE_UPLOAD_HINT } from '@/lib/clientUpload';
import { cloudinaryThumb } from '@/lib/cloudinaryUrl';
import ImageUploading from 'react-images-uploading';
import MuseumFrame, { MUSEUM_FRAMES_KEY } from '@/components/MuseumFrame';
import { FRAME_STYLES, resolveFrameStyle, type FrameStyleId } from '@/lib/frameStyles';
import ZibaraPlaceholder from '@/components/ZibaraPlaceholder';

interface SiteContent {
  _id: string;
  key: string;
  type: 'text' | 'image' | 'richtext' | 'array';
  value: any;
  section: string;
  description: string;
}

export default function AdminSiteContentPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [contents, setContents] = useState<SiteContent[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState('all');
  const [editingContent, setEditingContent] = useState<SiteContent | null>(null);
  const [uploading, setUploading] = useState(false);
  const [search, setSearch] = useState('');
  const [savingFrames, setSavingFrames] = useState(false);

  const uploadFile = async (file: File) => {
    setUploading(true);
    try {
      // Signed direct-to-Cloudinary upload: large originals never pass
      // through our server, so phone photos up to 20 MB upload reliably.
      const data = { url: await uploadImage(file) };
      toast.success('Image uploaded.');
      setEditingContent(prev => prev ? { ...prev, value: data.url } : null);
      return data;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to upload image.');
      return null;
    } finally {
      setUploading(false);
    }
  };

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.push('/admin/login');
    } else if (status === 'authenticated') {
      fetchContent();
    }
  }, [status, router]);

  const fetchContent = async () => {
    try {
      const res = await fetch('/api/admin/site-content');
      const data = await res.json();
      if (data.success) setContents(data.data);
    } catch (error) {
      console.error('Error fetching content:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async (content: SiteContent) => {
    setSaving(true);
    try {
      // Array blocks are edited as JSON (or one entry per line) and saved
      // back as real arrays, never as a flattened string.
      let value = content.value;
      if (content.type === 'array' && typeof value === 'string') {
        try { value = JSON.parse(value); }
        catch { value = value.split('\n').map((line: string) => line.trim()).filter(Boolean); }
      }
      const res = await fetch(`/api/admin/site-content/${content._id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || result.success === false) throw new Error(result.error || 'Failed to save content');
      fetchContent();
      setEditingContent(null);
      toast.success('Content updated successfully!');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to save content');
    } finally {
      setSaving(false);
    }
  };

  // Settings with their own controls (the Presentation panel) stay out of the
  // free-text grid, so they can only ever hold a valid value.
  const PANEL_KEYS = new Set([MUSEUM_FRAMES_KEY]);
  const editable = contents.filter(c => !PANEL_KEYS.has(c.key));
  const framesEntry = contents.find(c => c.key === MUSEUM_FRAMES_KEY);
  // The chosen frame: 'off' or a style id ('on' is the pre-styles value for noir).
  const currentFrame = resolveFrameStyle(framesEntry?.value)?.id ?? 'off';

  const chooseFrame = async (value: string) => {
    if (!framesEntry || savingFrames || value === currentFrame) return;
    const previous = framesEntry.value;
    setSavingFrames(true);
    // Shown at once; put back if the save fails.
    setContents(prev => prev.map(c => c._id === framesEntry._id ? { ...c, value } : c));
    try {
      const res = await fetch(`/api/admin/site-content/${framesEntry._id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || result.success === false) throw new Error(result.error || 'Could not save the setting');
      const chosen = FRAME_STYLES.find(style => style.id === value);
      toast.success(chosen ? `Pieces now hang in ${chosen.name}` : 'Frames are off');
    } catch (error) {
      setContents(prev => prev.map(c => c._id === framesEntry._id ? { ...c, value: previous } : c));
      toast.error(error instanceof Error ? error.message : 'Could not save the setting');
    } finally {
      setSavingFrames(false);
    }
  };

  const sections = [...new Set(editable.map(c => c.section))];
  const sectionContents = filter === 'all' ? editable : editable.filter(c => c.section === filter);
  const query = search.trim().toLowerCase();
  const filteredContents = query
    ? sectionContents.filter(c => `${c.key} ${c.description}`.toLowerCase().includes(query))
    : sectionContents;

  if (status === 'loading' || loading) return <BrandLoader label="Site Content" sublabel="ZIBARASTUDIO" tone="crimson" />;

  if (!session) return null;

  return (
    <div className="min-h-screen bg-zibara-black text-zibara-cream">
      <div className="max-w-7xl mx-auto px-6 md:px-8 pt-24 md:pt-28 pb-16">
        {/* Header */}
        <div className="flex items-start gap-4 border-b border-zibara-cream/5 pb-8 mb-10">
          <Link
            href="/admin"
            className="p-2 border border-zibara-cream/20 hover:border-zibara-cream/45 transition-colors text-zibara-cream/70 hover:text-zibara-cream shrink-0 mt-1"
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <p className="text-[9px] tracking-[0.5em] font-mono text-zibara-cream/55 uppercase mb-2">Editorial</p>
            <h1 className="font-cormorant text-4xl md:text-5xl font-light uppercase tracking-[0.15em] text-zibara-cream">
              Site Content
            </h1>
            <p className="text-[11px] font-mono text-zibara-cream/65 mt-2">
              Edit text, images, and content across the site
            </p>
          </div>
        </div>

        {/* Presentation */}
        <section aria-labelledby="presentation-title" className="mb-10 border border-zibara-cream/10 bg-zibara-deep p-6 md:p-8">
          <p className="text-[9px] tracking-[0.5em] font-mono text-zibara-cream/55 uppercase mb-3">Presentation</p>
          <h2 id="presentation-title" className="font-cormorant text-3xl font-light uppercase tracking-[0.12em] text-zibara-cream">
            Museum frames
          </h2>
          <p className="mt-3 max-w-2xl text-[11px] font-mono leading-relaxed text-zibara-cream/65">
            Hang every piece as a work of art. The frame you choose surrounds product images in the shop, collections, categories and on each product page, with a wall label under the main image. The carved frames are real historic frames from The Met&apos;s public-domain collection.
          </p>

          <div role="radiogroup" aria-labelledby="presentation-title" className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {[{ id: 'off', name: 'No frame', description: 'Full-bleed imagery.' }, ...FRAME_STYLES].map((option) => {
              const selected = currentFrame === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => chooseFrame(option.id)}
                  disabled={!framesEntry || savingFrames}
                  className={`group flex flex-col text-left p-3 border transition-colors duration-300 disabled:cursor-wait ${
                    selected ? 'border-zibara-gold/70 bg-zibara-gold/[0.06]' : 'border-zibara-cream/10 hover:border-zibara-cream/30'
                  }`}
                >
                  <div className="flex h-44 items-center justify-center px-2" aria-hidden="true">
                    <div className="w-[7.5rem]">
                      <MuseumFrame styleId={option.id as FrameStyleId | 'off'}>
                        <div className="relative aspect-[3/4] overflow-hidden bg-zibara-espresso">
                          <ZibaraPlaceholder label="The Piece" sublabel="Z" tone="crimson" variant="compact" hideLabel className="absolute inset-0 h-full w-full" />
                        </div>
                      </MuseumFrame>
                    </div>
                  </div>
                  <span className="mt-3 flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.25em] text-zibara-cream">
                    <span className={`h-2 w-2 shrink-0 rounded-full border ${selected ? 'border-zibara-gold bg-zibara-gold' : 'border-zibara-cream/40'}`} />
                    {option.name}
                  </span>
                  <span className="mt-1.5 text-[9px] font-mono leading-relaxed text-zibara-cream/50">{option.description}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-4 text-[9px] font-mono text-zibara-cream/40">
            {savingFrames ? 'Saving…' : 'Visitors see the change on their next page load.'}
          </p>
        </section>

        {/* Search */}
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search content keys and descriptions"
          aria-label="Search site content"
          className="mb-4 w-full px-4 py-3 border border-zibara-cream/20 bg-zibara-deep text-[11px] font-mono text-zibara-cream placeholder:text-zibara-cream/35 focus:outline-none focus:border-zibara-cream/45"
        />

        {/* Filters */}
        <div className="mb-8 flex gap-2 flex-wrap">
          <button
            onClick={() => setFilter('all')}
            className={filter === 'all'
              ? 'px-3 py-1.5 bg-zibara-crimson text-zibara-cream text-[10px] font-mono uppercase tracking-[0.3em]'
              : 'px-3 py-1.5 border border-zibara-cream/20 text-[10px] font-mono uppercase tracking-[0.3em] text-zibara-cream/60 hover:border-zibara-cream/40 hover:text-zibara-cream/80 transition-colors'
            }
          >
            All ({editable.length})
          </button>
          {sections.map(section => (
            <button
              key={section}
              onClick={() => setFilter(section)}
              className={filter === section
                ? 'px-3 py-1.5 bg-zibara-crimson text-zibara-cream text-[10px] font-mono uppercase tracking-[0.3em]'
                : 'px-3 py-1.5 border border-zibara-cream/20 text-[10px] font-mono uppercase tracking-[0.3em] text-zibara-cream/60 hover:border-zibara-cream/40 hover:text-zibara-cream/80 transition-colors'
              }
            >
              {section} ({editable.filter(c => c.section === section).length})
            </button>
          ))}
        </div>

        {/* Content Grid */}
        {filteredContents.length === 0 ? (
          <div className="border border-zibara-cream/10 p-12 text-center">
            <p className="text-[11px] font-mono text-zibara-cream/65 mb-2">No content found</p>
            <p className="text-[11px] font-mono text-zibara-cream/40">Run the seed script to populate site content.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px bg-zibara-cream/5 border border-zibara-cream/5">
            {filteredContents.map((content) => (
              <div key={content._id} className="bg-zibara-black p-5 flex flex-col">
                <div className="flex-1">
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <h3 className="text-[10px] font-mono uppercase tracking-[0.2em] text-zibara-cream break-all">{content.key}</h3>
                    <span className="text-[9px] font-mono uppercase tracking-[0.2em] px-2 py-0.5 border border-zibara-cream/20 text-zibara-cream/55 shrink-0">
                      {content.type}
                    </span>
                  </div>
                  <p className="text-[9px] font-mono text-zibara-cream/40 tracking-[0.2em] uppercase mb-3">{content.description}</p>

                  {content.type === 'image' ? (
                    <div className="aspect-video bg-zibara-deep overflow-hidden flex items-center justify-center">
                      {content.value ? (
                        <img
                          src={cloudinaryThumb(content.value, 480)}
                          alt={content.key}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-[9px] font-mono uppercase tracking-[0.3em] text-zibara-cream/35">
                          No image set
                        </span>
                      )}
                    </div>
                  ) : (
                    <p className="text-[11px] font-mono text-zibara-cream/65 line-clamp-3 leading-relaxed">
                      {typeof content.value === 'string' ? content.value : JSON.stringify(content.value)}
                    </p>
                  )}
                </div>
                <button
                  onClick={() => setEditingContent(content)}
                  className="w-full mt-4 px-5 py-2 bg-zibara-crimson text-zibara-cream text-[10px] font-mono uppercase tracking-[0.3em] hover:bg-zibara-blood transition-colors"
                >
                  Edit
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Edit Modal */}
        {editingContent && (
          <div className="fixed inset-0 bg-zibara-black/80 flex items-center justify-center z-50 p-4">
            <div className="bg-zibara-deep border border-zibara-cream/10 max-w-2xl w-full max-h-[90vh] overflow-y-auto">
              <div className="p-6 border-b border-zibara-cream/8">
                <p className="text-[9px] tracking-[0.5em] font-mono text-zibara-cream/55 uppercase mb-1">Editing</p>
                <h2 className="font-cormorant text-2xl font-light uppercase tracking-[0.15em] text-zibara-cream mb-1">
                  Content Block
                </h2>
                <p className="text-[11px] font-mono text-zibara-cream/55">{editingContent.description}</p>
              </div>

              <div className="p-6 space-y-4">
                {/* Read-only info */}
                <div className="border border-zibara-cream/8 p-4 space-y-2 bg-zibara-black/20">
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] font-mono uppercase tracking-[0.35em] text-zibara-cream/55">Key:</span>
                    <span className="text-[11px] font-mono text-zibara-cream/80 break-all">{editingContent.key}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] font-mono uppercase tracking-[0.35em] text-zibara-cream/55">Section:</span>
                    <span className="text-[11px] font-mono text-zibara-cream/80 capitalize">{editingContent.section}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] font-mono uppercase tracking-[0.35em] text-zibara-cream/55">Type:</span>
                    <span className="text-[11px] font-mono text-zibara-cream/80 capitalize">{editingContent.type}</span>
                  </div>
                </div>

                {/* Value input */}
                <div>
                  <label className="block text-[9px] font-mono uppercase tracking-[0.35em] text-zibara-cream/55 mb-2">
                    Value
                  </label>
                  {editingContent.type === 'richtext' || editingContent.type === 'text' || editingContent.type === 'array' ? (
                    <textarea
                      value={editingContent.type === 'array' && typeof editingContent.value !== 'string' ? JSON.stringify(editingContent.value, null, 2) : editingContent.value}
                      onChange={(e) => setEditingContent({ ...editingContent, value: e.target.value })}
                      className="w-full px-4 py-3 border border-zibara-cream/35 focus:outline-none focus:ring-2 focus:ring-zibara-gold/50 focus:border-transparent min-h-[150px] text-sm bg-zibara-black/40 text-zibara-cream"
                      placeholder="Enter content..."
                    />
                  ) : editingContent.type === 'image' ? (
                    <div className="space-y-3">
                      <ImageUploading
                        multiple={false}
                        value={editingContent.value ? [{ data_url: editingContent.value }] : []}
                        onChange={(imageList) => {
                          if (imageList[0]?.file) uploadFile(imageList[0].file);
                        }}
                        maxNumber={1}
                        dataURLKey="data_url"
                      >
                        {({ imageList, onImageUpload, onImageUpdate, onImageRemove, isDragging, dragProps }) => (
                          <div className="space-y-3">
                            {editingContent.value && (
                              <div className="relative aspect-video bg-zibara-deep overflow-hidden border border-zibara-cream/25">
                                <img src={cloudinaryThumb(editingContent.value, 768)} alt="Preview" className="w-full h-full object-cover" />
                                <div className="absolute inset-0 bg-black/50 opacity-0 hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => onImageUpdate(0)}
                                    className="px-4 py-2 border border-zibara-cream/25 text-[10px] font-mono uppercase tracking-[0.3em] text-zibara-cream/65 hover:border-zibara-cream/50 hover:text-zibara-cream transition-colors"
                                  >
                                    Update
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onImageRemove(0);
                                      setEditingContent(prev => prev ? { ...prev, value: '' } : null);
                                    }}
                                    className="px-4 py-2 border border-zibara-crimson/50 text-zibara-crimson text-[10px] font-mono uppercase tracking-[0.3em] hover:bg-zibara-crimson hover:text-zibara-cream transition-colors"
                                  >
                                    Remove
                                  </button>
                                </div>
                              </div>
                            )}

                            <button
                              type="button"
                              onClick={editingContent.value ? () => onImageUpdate(0) : onImageUpload}
                              {...dragProps}
                              disabled={uploading}
                              className={`flex items-center gap-2 px-5 py-2 text-[10px] font-mono uppercase tracking-[0.3em] transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                                isDragging
                                  ? 'bg-zibara-crimson text-zibara-cream'
                                  : 'border border-zibara-cream/25 text-zibara-cream/65 hover:border-zibara-cream/50 hover:text-zibara-cream'
                              }`}
                            >
                              <Upload size={14} />
                              {uploading ? 'Uploading...' : editingContent.value ? 'Change Image' : 'Upload Image'}
                            </button>

                            <input
                              type="url"
                              value={editingContent.value}
                              onChange={(e) => setEditingContent({ ...editingContent, value: e.target.value })}
                              className="w-full px-4 py-3 border border-zibara-cream/35 focus:outline-none focus:ring-2 focus:ring-zibara-gold/50 focus:border-transparent text-sm bg-zibara-black/40 text-zibara-cream"
                              placeholder="Or paste image URL here"
                            />
                          </div>
                        )}
                      </ImageUploading>
                      <p className="text-[9px] font-mono text-zibara-cream/40">{IMAGE_UPLOAD_HINT}</p>
                    </div>
                  ) : (
                    <input
                      type="text"
                      value={editingContent.value}
                      onChange={(e) => setEditingContent({ ...editingContent, value: e.target.value })}
                      className="w-full px-4 py-3 border border-zibara-cream/35 focus:outline-none focus:ring-2 focus:ring-zibara-gold/50 focus:border-transparent text-sm bg-zibara-black/40 text-zibara-cream"
                      placeholder="Value"
                    />
                  )}
                </div>
              </div>

              <div className="p-6 border-t border-zibara-cream/8 flex flex-col sm:flex-row justify-end gap-3">
                <button
                  onClick={() => setEditingContent(null)}
                  className="px-5 py-2 border border-zibara-cream/25 text-[10px] font-mono uppercase tracking-[0.3em] text-zibara-cream/65 hover:border-zibara-cream/50 hover:text-zibara-cream transition-colors order-2 sm:order-1"
                >
                  Cancel
                </button>
                <button
                  onClick={() => handleSave(editingContent)}
                  disabled={saving}
                  className="flex items-center justify-center gap-2 px-5 py-2 bg-zibara-crimson text-zibara-cream text-[10px] font-mono uppercase tracking-[0.3em] hover:bg-zibara-blood transition-colors disabled:opacity-50 order-1 sm:order-2"
                >
                  <Save size={12} />
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
