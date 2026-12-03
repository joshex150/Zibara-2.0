import { NextRequest } from 'next/server';
import { isValidObjectId } from 'mongoose';
import { revalidateTag } from 'next/cache';
import connectDB from '@/lib/mongodb';
import CurrencyRate from '@/models/CurrencyRate';
import Product from '@/models/Product';
import { requireAdmin } from '@/lib/adminAuth';
import { ApiError, handleApiError, parseJson } from '@/lib/api';
import { currencySchema } from '@/lib/schemas';

function serialize(rate: any) {
  return {
    _id: rate._id.toString(), code: rate.code, name: rate.name, symbol: rate.symbol,
    rate: rate.rate, pricingRate: rate.pricingRate ?? null, isActive: rate.isActive, isDefault: rate.isDefault,
    decimalPlaces: rate.decimalPlaces, createdAt: rate.createdAt, updatedAt: rate.updatedAt,
  };
}

export async function GET(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    await connectDB();
    const rates = await CurrencyRate.find().sort({ code: 1 }).lean();
    return Response.json({ success: true, rates: rates.map(serialize) });
  } catch (error) { return handleApiError(error, 'admin.currency.list_failed'); }
}

export async function POST(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const body = await parseJson(request, currencySchema);
    if (body.code === 'USD' && body.rate !== 1) throw new ApiError(400, 'USD is the base currency and must have a rate of 1.', 'INVALID_BASE_RATE');
    if (body.isDefault && !body.isActive) throw new ApiError(400, 'The default currency must be active.', 'INVALID_DEFAULT_CURRENCY');
    await connectDB();
    const existing = await CurrencyRate.findOne({ code: body.code });
    const rate = existing || new CurrencyRate({ code: body.code });
    const { pricingRate, ...fields } = body;
    rate.set(fields);
    // Only naira prices are converted with a pricing rate; left out, it keeps
    // its current value, and blank clears it back to the market rate.
    if (body.code === 'NGN' && pricingRate !== undefined) rate.set('pricingRate', pricingRate === '' ? null : pricingRate);
    await rate.save();
    if (body.isDefault) await CurrencyRate.updateMany({ _id: { $ne: rate._id } }, { $set: { isDefault: false } });
    revalidateTag('currency-rates', { expire: 0 });
    return Response.json({ success: true, rate: serialize(rate) });
  } catch (error) { return handleApiError(error, 'admin.currency.save_failed'); }
}

export async function DELETE(request: NextRequest) {
  const authError = await requireAdmin(request); if (authError) return authError;
  try {
    const id = new URL(request.url).searchParams.get('id') || '';
    if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid currency identifier.', 'VALIDATION_ERROR');
    await connectDB();
    const currency = await CurrencyRate.findById(id);
    if (!currency) throw new ApiError(404, 'Currency not found.', 'NOT_FOUND');
    if (currency.code === 'USD' || currency.isDefault) throw new ApiError(400, 'The base or default currency cannot be deleted.', 'PROTECTED_CURRENCY');
    if (currency.code === 'NGN' && await Product.exists({ priceCurrency: 'NGN' })) {
      throw new ApiError(400, 'NGN cannot be deleted while products are priced in naira.', 'PROTECTED_CURRENCY');
    }
    await currency.deleteOne();
    revalidateTag('currency-rates', { expire: 0 });
    return Response.json({ success: true });
  } catch (error) { return handleApiError(error, 'admin.currency.delete_failed'); }
}
