import { NextRequest } from 'next/server';
import { revalidateTag } from 'next/cache';
import connectDB from '@/lib/mongodb';
import SizeGuide from '@/models/SizeGuide';
import { requireAdmin } from '@/lib/adminAuth';
import { handleApiError, parseJson, success } from '@/lib/api';
import { sizeGuideSchema } from '@/lib/schemas';

const defaultGuide = {
  productMeasurements: [], bodyMeasurements: [], fitType: 'regular', stretch: 'slight',
  measurementTips: [
    'Measure around the fullest part of your bust, keeping the tape parallel to the floor.',
    'Measure around your natural waistline, which is the narrowest part of your torso.',
    'Measure around the fullest part of your hips, keeping the tape parallel to the floor.',
    'For tops: measure from the highest point of your shoulder to your desired length.',
    'Measure from the shoulder seam to your wrist bone with your arm slightly bent.',
  ],
  sizeTips: [
    'If you are between sizes, we recommend sizing up for a more comfortable fit.',
    'Our pieces are cut close to the body; fluid fabrics drape and settle as you wear them.',
    'Hand-finished pieces may vary by 1-2 cm from the listed measurements.',
    'For questions about sizing, please contact us before ordering.',
  ],
};

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const sizeGuide = await SizeGuide.findOneAndUpdate({}, { $setOnInsert: defaultGuide }, { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true }).lean();
    return success(sizeGuide);
  } catch (error) { return handleApiError(error, 'admin.size_guide.read_failed'); }
}

export async function PUT(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const body = await parseJson(request, sizeGuideSchema);
    await connectDB();
    const sizeGuide = await SizeGuide.findOneAndUpdate({}, { $set: { ...body, updatedAt: new Date() } }, { returnDocument: 'after', upsert: true, runValidators: true, setDefaultsOnInsert: true }).lean();
    revalidateTag('size-guide', { expire: 0 });
    return success(sizeGuide);
  } catch (error) { return handleApiError(error, 'admin.size_guide.update_failed'); }
}
