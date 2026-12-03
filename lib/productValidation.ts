import { ApiError } from '@/lib/api';

type ProductDiscount = { enabled?: boolean; type?: 'fixed' | 'percentage'; value?: number; startsAt?: string | null; endsAt?: string | null };

export function assertValidProductDiscount(price: number, discount?: ProductDiscount) {
  if (!discount?.enabled) return;
  const value = Number(discount.value);
  if (!Number.isFinite(value) || value <= 0) throw new ApiError(400, 'Active discounts require a value greater than zero.', 'INVALID_DISCOUNT');
  if (discount.type === 'percentage' && value > 100) throw new ApiError(400, 'Percentage discounts cannot exceed 100%.', 'INVALID_DISCOUNT');
  if (discount.type === 'fixed' && value >= price) throw new ApiError(400, 'A fixed discount must remain below the product price.', 'INVALID_DISCOUNT');
  if (discount.startsAt && discount.endsAt && new Date(discount.startsAt) >= new Date(discount.endsAt)) {
    throw new ApiError(400, 'Discount end date must be after its start date.', 'INVALID_DISCOUNT');
  }
}
