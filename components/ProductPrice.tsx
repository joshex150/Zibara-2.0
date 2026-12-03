'use client';

import { useCurrency } from '@/context/CurrencyContext';
import { getActiveProductPrice } from '@/lib/productPricing';

type ProductPriceProps = {
  product: Parameters<typeof getActiveProductPrice>[0];
  className?: string;
};

export default function ProductPrice({ product, className = '' }: ProductPriceProps) {
  const { formatPrice } = useCurrency();
  const pricing = getActiveProductPrice(product);
  return (
    <p className={`price-text ${className}`}>
      {pricing.discounted && (
        <span className="mr-2 opacity-50 line-through">{formatPrice(pricing.originalPrice, pricing.currency)}</span>
      )}
      {/* A non-breaking space holds the line while the currency resolves, so
          nothing below shifts when the price appears. */}
      {formatPrice(pricing.price, pricing.currency) || ' '}
    </p>
  );
}
