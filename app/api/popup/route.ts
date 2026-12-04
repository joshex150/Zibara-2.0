import { NextResponse } from 'next/server';
import { unstable_cache } from 'next/cache';
import connectDB from '@/lib/mongodb';
import Popup from '@/models/Popup';

export const dynamic = 'force-dynamic';

const disabledPopup = {
  enabled: false, title: '', message: '', showButton: false,
  buttonText: '', buttonLink: '', showOnce: true, revision: 1, mode: 'notice',
};
type PopupRecord = typeof disabledPopup & { updatedAt?: Date };

const getCachedPopup = unstable_cache(
  async () => {
    await connectDB();
    const popup = await Popup.findOne().sort({ updatedAt: -1 }).lean() as PopupRecord | null;
    return popup ? {
      enabled: Boolean(popup.enabled),
      title: String(popup.title || ''),
      message: String(popup.message || ''),
      showButton: Boolean(popup.showButton),
      buttonText: String(popup.buttonText || ''),
      buttonLink: String(popup.buttonLink || ''),
      showOnce: Boolean(popup.showOnce),
      revision: Number(popup.revision || 1),
      mode: popup.mode === 'newsletter' ? 'newsletter' : 'notice',
      updatedAt: popup.updatedAt,
    } : disabledPopup;
  },
  ['public-popup-settings'],
  // Saving the popup in the admin clears this at once; the hour is a backstop.
  { revalidate: 3600, tags: ['popup-settings'] },
);

export async function GET() {
  try {
    const data = await getCachedPopup();
    return NextResponse.json({ success: true, popup: data }, {
      headers: { 'Cache-Control': 'private, max-age=0, must-revalidate' },
    });
  } catch (error) {
    console.error('Error fetching popup:', error);
    return NextResponse.json({ success: false, popup: disabledPopup, error: 'Failed to fetch popup' }, { status: 500 });
  }
}
