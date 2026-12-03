import { getActiveProductPrice } from '@/lib/productPricing';

type DiscountBadgeProps = {
  product: Parameters<typeof getActiveProductPrice>[0];
  className?: string;
};

// Overlay badge for product imagery. Parent container must be `relative`.
export default function DiscountBadge({ product, className = '' }: DiscountBadgeProps) {
  const pricing = getActiveProductPrice(product);
  if (!pricing.discounted || pricing.originalPrice <= 0) return null;
  const percent = Math.round((1 - pricing.price / pricing.originalPrice) * 100);
  if (percent < 1) return null;
  return (
    <span
      className={`absolute right-3 top-3 z-10 bg-zibara-crimson px-1.5 py-0.5 text-[8px] font-mono uppercase tracking-[0.25em] text-zibara-cream ${className}`}
    >
      −{percent}%
    </span>
  );
}
