import { NextRequest } from 'next/server';
import { revalidateTag } from 'next/cache';
import connectDB from '@/lib/mongodb';
import Popup from '@/models/Popup';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, parseJson, success } from '@/lib/api';
import { popupSchema } from '@/lib/schemas';

const defaults = {
  enabled: false, title: 'SPECIAL ANNOUNCEMENT', message: 'Welcome to ZIBARASTUDIO!',
  showButton: true, buttonText: 'Shop Now', buttonLink: '/shop', showOnce: true, revision: 1,
};

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const popup = await Popup.findOneAndUpdate({}, { $setOnInsert: defaults }, { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true }).lean();
    return success(popup, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.popup.read_failed'); }
}

export async function PUT(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const data = await parseJson(request, popupSchema);
    await connectDB();
    const existing = await Popup.findOne().sort({ updatedAt: -1 });
    const changed = !existing || Object.entries(data).some(([key, value]) => existing.get(key) !== value);
    const revision = existing ? Number(existing.revision || 1) + (changed ? 1 : 0) : 1;
    const popup = existing
      ? await Popup.findByIdAndUpdate(existing._id, { $set: { ...data, revision, updatedAt: new Date() } }, { returnDocument: 'after', runValidators: true }).lean()
      : await Popup.create({ ...data, revision });
    revalidateTag('popup-settings', { expire: 0 });
    return success(popup, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return handleApiError(error, 'admin.popup.update_failed'); }
}
