import { NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import { readCommerceConfig } from '@/lib/commerce';

export async function GET() {
  try {
    await connectDB();
    const config = await readCommerceConfig();
    return NextResponse.json({ success: true, data: {
      expressEnabled: config.expressEnabled,
      nigeriaShippingFee: config.nigeriaShippingFee,
      internationalShippingFee: config.internationalShippingFee,
      nigeriaFreeShippingThreshold: config.nigeriaFreeShippingThreshold,
      internationalFreeShippingThreshold: config.internationalFreeShippingThreshold,
      expressFeePerUnit: config.expressFeePerUnit,
      standardProductionMessage: config.standardProductionMessage,
      expressProductionMessage: config.expressProductionMessage,
    } });
  } catch {
    return NextResponse.json({ success: false, error: 'Unable to load commerce settings.' }, { status: 500 });
  }
}
