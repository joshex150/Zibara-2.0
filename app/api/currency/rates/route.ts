import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import { getPublicCurrencyRates } from '@/lib/currencyRates';

export async function GET(request: NextRequest) {
  try {
    await connectDB();

    // Only active currencies that admin has declared in the database
    // If admin hasn't set up any currencies yet, return empty array
    // The frontend will handle fallback to defaults if needed
    return NextResponse.json({
      success: true,
      rates: await getPublicCurrencyRates(),
    });
  } catch (error: any) {
    console.error('Error fetching currency rates:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}
