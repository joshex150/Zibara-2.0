'use client';

import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, HardDrive, RefreshCw, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import PageLoadingState from '@/components/PageLoadingState';
import { cloudinaryThumb } from '@/lib/cloudinaryUrl';

type UnusedImage = { publicId: string; url: string; bytes: number; createdAt: string };
type CleanupReport = {
  dryRun: boolean;
  scanned: number;
  referenced: number;
  unusedCount: number;
  unusedBytes: number;
  recentSkipped: number;
  deletedCount: number;
  unused: UnusedImage[];
};

const formatBytes = (bytes: number) => {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

export default function AdminMediaPage() {
  const { status } = useSession();
  const router = useRouter();
  const [report, setReport] = useState<CleanupReport | null>(null);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    if (status === 'unauthenticated') router.push('/admin/login');
  }, [status, router]);

  if (status === 'loading') return <PageLoadingState label="Loading media cleanup" />;
  if (status !== 'authenticated') return null;

  const runCleanup = async (dryRun: boolean) => {
    if (!dryRun && !window.confirm(`Permanently delete ${report?.unusedCount ?? 0} unused images from Cloudinary? This cannot be undone.`)) return;
    setWorking(true);
    try {
      const response = await fetch('/api/admin/media/cleanup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || 'Cleanup failed.');
      setReport(data.data);
      if (dryRun) {
        toast.success(data.data.unusedCount
          ? `Found ${data.data.unusedCount} unused image${data.data.unusedCount === 1 ? '' : 's'} (${formatBytes(data.data.unusedBytes)}).`
          : 'No unused images found — your media library is clean.');
      } else {
        toast.success(`Deleted ${data.data.deletedCount} image${data.data.deletedCount === 1 ? '' : 's'} and freed ${formatBytes(data.data.unusedBytes)}.`);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Cleanup failed.');
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="min-h-screen bg-zibara-black p-4 md:p-8 pt-24 md:pt-28 text-zibara-cream">
      <div className="mx-auto max-w-5xl">
        <div className="mb-8 flex items-center gap-4">
          <Link href="/admin" className=" bg-zibara-deep p-2 transition-colors hover:bg-zibara-cream/10">
            <ArrowLeft size={20} className="text-zibara-cream" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-zibara-cream">Media Cleanup</h1>
            <p className="text-sm text-zibara-cream/70">Find and purge Cloudinary images that are no longer used anywhere on the site.</p>
          </div>
        </div>

        <div className="mb-6 bg-zibara-deep p-6">
          <p className="text-sm text-zibara-cream/75">
            The scan compares everything in your Cloudinary folder against every image referenced by
            products, collections, categories, site content, custom orders, orders, and active checkouts.
            Anything unreferenced is safe to delete. Uploads from the last 24 hours are always kept,
            in case they belong to a form that has not been saved yet.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => runCleanup(true)}
              disabled={working}
              className="flex items-center gap-2 border-2 border-zibara-cream/50 bg-zibara-deep px-4 py-2 font-semibold text-zibara-cream transition-colors hover:bg-zibara-crimson hover:text-zibara-cream disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw size={16} className={working ? 'animate-spin' : ''} />
 {working ? 'Working…' : 'Scan for unused images'}
            </button>
            {report && report.unusedCount > 0 && (
              <button
                type="button"
                onClick={() => runCleanup(false)}
                disabled={working}
                className="flex items-center gap-2 bg-zibara-crimson px-4 py-2 font-semibold text-zibara-cream transition-colors hover:bg-zibara-crimson disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Trash2 size={16} />
                Delete {report.unusedCount} unused ({formatBytes(report.unusedBytes)})
              </button>
            )}
          </div>
        </div>

        {report && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              {[
                { label: 'Images in Cloudinary', value: report.scanned },
                { label: 'In use on the site', value: report.referenced },
                { label: 'Unused (deletable)', value: report.unusedCount },
                { label: 'Reclaimable space', value: formatBytes(report.unusedBytes) },
              ].map((stat) => (
                <div key={stat.label} className=" bg-zibara-deep p-4">
                  <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-zibara-cream/55">
                    <HardDrive size={14} />
                    {stat.label}
                  </div>
                  <p className="mt-2 text-2xl font-bold text-zibara-cream">{stat.value}</p>
                </div>
              ))}
            </div>

            {report.recentSkipped > 0 && (
              <p className="text-sm text-zibara-cream/80">
                {report.recentSkipped} recent upload{report.recentSkipped === 1 ? '' : 's'} from the last 24 hours
                {report.recentSkipped === 1 ? ' was' : ' were'} skipped for safety — scan again tomorrow to include them.
              </p>
            )}

            {report.deletedCount > 0 && (
              <p className=" bg-zibara-deep p-4 text-sm font-semibold text-zibara-cream">
                Deleted {report.deletedCount} image{report.deletedCount === 1 ? '' : 's'} and freed {formatBytes(report.unusedBytes)}. Run another scan to confirm.
              </p>
            )}

            {report.dryRun && report.unused.length > 0 && (
              <div>
                <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-zibara-cream">
                  Unused images{report.unusedCount > report.unused.length ? ` (showing ${report.unused.length} of ${report.unusedCount})` : ''}
                </h2>
                <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6">
                  {report.unused.map((image) => (
                    <div key={image.publicId} className="overflow-hidden bg-zibara-deep">
                      <div className="aspect-square bg-zibara-deep">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={cloudinaryThumb(image.url, 240)} alt={image.publicId} loading="lazy" className="h-full w-full object-cover" />
                      </div>
                      <p className="truncate px-2 py-1 text-[10px] text-zibara-cream/55" title={image.publicId}>
                        {formatBytes(image.bytes)} · {new Date(image.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
