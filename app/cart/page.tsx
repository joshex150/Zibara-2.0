'use client';

import React from 'react';
import { Link } from 'next-view-transitions';
import { Minus, Plus, X } from 'lucide-react';
import { useCart } from '@/context/CartContext';
import { useCurrency } from '@/context/CurrencyContext';
import { useData } from '@/context/DataContext';
import { getActiveProductPrice, productPriceCurrency, type ProductPriceCurrency } from '@/lib/productPricing';
import AnimatedHeading from '@/components/AnimatedHeading';
import ProductImage from '@/components/ProductImage';

export default function CartPage() {
  const { cart, ready, updateQuantity, removeFromCart, cartCount, express, expressEligible, setExpress } = useCart();
  const { formatPrice, convertPrice, selectedCurrency } = useCurrency();
  const { products, commerce } = useData();

  const expressFee = express && commerce ? commerce.expressFeePerUnit * cartCount : 0;

  // Prefer live product pricing (with any active discount) over the price
  // captured at add-to-cart time, so the bag matches the checkout quote.
  const linePricing = (item: { id: string; price: number; priceCurrency?: string }) => {
    const product = products.find((p) => p._id === item.id);
    return product
      ? getActiveProductPrice(product)
      : { price: item.price, originalPrice: item.price, discounted: false, currency: productPriceCurrency(item) };
  };
  // Lines may be priced in different currencies, so each currency's lines are
  // added up and converted to the shopper's currency before being combined.
  const subtotalIn = (currency: ProductPriceCurrency) => cart.reduce((total, item) => {
    const pricing = linePricing(item);
    return pricing.currency === currency ? total + pricing.price * item.quantity : total;
  }, 0);
  const nairaSubtotal = subtotalIn('NGN');
  const displaySubtotal = convertPrice(subtotalIn('USD'), 'USD') + (nairaSubtotal ? convertPrice(nairaSubtotal, 'NGN') : 0);
  const displayTotal = displaySubtotal + convertPrice(expressFee, 'USD');

  return (
    <div className="min-h-screen bg-zibara-black text-zibara-cream pt-24 md:pt-28">
      <div className="max-w-[1200px] mx-auto px-6 md:px-8 pb-24">

        {/* Header */}
        <div className="mb-12 border-b border-zibara-cream/5 pb-8">
          <AnimatedHeading
            tag="h1"
            className="font-display font-light text-[clamp(2.5rem,7vw,6rem)] leading-none uppercase text-zibara-cream"
            style={{ fontFamily: 'var(--font-cormorant), serif' } as React.CSSProperties}
          >
            Your Bag
          </AnimatedHeading>
          <p className="mt-3 text-[10px] tracking-[0.4em] font-mono text-zibara-cream/65 uppercase">
            {/* A non-breaking space holds the line until the saved bag is read. */}
            {ready ? `${cartCount} ${cartCount === 1 ? 'piece' : 'pieces'}` : ' '}
          </p>
        </div>

        {!ready ? (
          // The saved bag lives in this browser and is read after the first
          // paint. Holding the space (instead of flashing "empty") keeps the
          // page still until it arrives.
          <div className="min-h-[40vh]" aria-busy="true" />
        ) : cart.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-32 gap-6">
            <p className="text-[11px] font-mono text-zibara-cream/75 tracking-widest uppercase">Your bag is empty</p>
            <Link href="/shop" className="text-[10px] tracking-[0.35em] font-mono text-zibara-cream/65 hover:text-zibara-cream transition-colors uppercase border-b border-current pb-0.5">
              Explore the collection →
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-12 lg:gap-16">

            {/* Cart items */}
            <div className="lg:col-span-2 space-y-0">
              {cart.map((item) => {
                const pricing = linePricing(item);
                return (
                  <div
                    key={`${item.id}-${item.size}-${item.color}`}
                    className="flex gap-5 py-6 border-b border-zibara-cream/10"
                  >
                    {/* Image */}
                    <div className="relative w-24 md:w-32 flex-shrink-0 aspect-[3/4] overflow-hidden bg-zibara-espresso">
                      <ProductImage
                        src={item.image}
                        name={item.name}
                        sublabel={item.color || item.size || 'BAG ITEM'}
                        variant="compact"
                        tone="espresso"
                        sizes="128px"
                      />
                    </div>

                    {/* Info */}
                    <div className="flex-1 flex flex-col justify-between">
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <Link href={`/product/${item.id}`} className="text-[11px] uppercase tracking-wider font-mono text-zibara-cream/80 hover:text-zibara-cream transition-colors">
                              {item.name}
                            </Link>
                            <div className="flex gap-3 mt-1">
                              {item.size && <p className="text-[9px] font-mono text-zibara-cream/70 uppercase">{item.size}</p>}
                              {item.color && <p className="text-[9px] font-mono text-zibara-cream/70 uppercase">{item.color}</p>}
                            </div>
                          </div>
                          <button
                            onClick={() => removeFromCart(item.id, item.size, item.color)}
                            className="text-zibara-cream/55 hover:text-zibara-cream transition-colors mt-0.5"
                            aria-label={`Remove ${item.name}`}
                          >
                            <X size={14} strokeWidth={1.2} />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between mt-4">
                        {/* Quantity */}
                        <div className="inline-flex items-center border border-zibara-cream/25">
                          <button
                            onClick={() => updateQuantity(item.id, item.size, Math.max(1, item.quantity - 1), item.color)}
                            aria-label="Decrease quantity"
                            className="w-8 h-8 flex items-center justify-center text-zibara-cream/65 hover:text-zibara-cream transition-colors"
                          >
                            <Minus size={10} />
                          </button>
                          <span className="w-8 text-center text-[10px] font-mono text-zibara-cream tabular-nums">{item.quantity}</span>
                          <button
                            onClick={() => updateQuantity(item.id, item.size, item.quantity + 1, item.color)}
                            aria-label="Increase quantity"
                            className="w-8 h-8 flex items-center justify-center text-zibara-cream/65 hover:text-zibara-cream transition-colors"
                          >
                            <Plus size={10} />
                          </button>
                        </div>

                        {/* Price */}
                        <p className="price-text text-[11px] font-mono text-zibara-cream text-right">
                          {pricing.discounted && (
                            <span className="mr-2 text-zibara-cream/45 line-through">
                              {formatPrice(pricing.originalPrice * item.quantity, pricing.currency)}
                            </span>
                          )}
                          {formatPrice(pricing.price * item.quantity, pricing.currency) || ' '}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Order summary */}
            <div className="lg:col-span-1">
              <div className="space-y-4 pt-0">
                <p className="text-[9px] tracking-[0.4em] font-mono text-zibara-cream/65 uppercase border-t border-zibara-cream/10 pt-6 pb-2">Order Summary</p>

                <div className="flex justify-between text-[10px] font-mono text-zibara-cream/75">
                  <span>Subtotal</span>
                  <span className="price-text">{formatPrice(displaySubtotal, selectedCurrency) || ' '}</span>
                </div>

                <div className="flex justify-between text-[10px] font-mono text-zibara-cream/75">
                  <span>Shipping</span>
                  <span>Calculated at checkout</span>
                </div>

                {commerce?.expressEnabled && (
                  <div className="border border-zibara-cream/15 p-4">
                    <label className={`flex items-start justify-between gap-3 ${!expressEligible ? 'opacity-60' : 'cursor-pointer'}`}>
                      <span>
                        <span className="block text-[10px] tracking-[0.3em] font-mono uppercase text-zibara-cream">Express production</span>
                        <span className="block mt-1 text-[10px] font-mono leading-relaxed text-zibara-cream/60">
                          {express ? commerce.expressProductionMessage : commerce.standardProductionMessage}
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        checked={express}
                        disabled={!expressEligible}
                        onChange={(e) => setExpress(e.target.checked)}
                        className="zibara-check mt-0.5"
                      />
                    </label>
                    {express && (
                      <p className="mt-2 text-[10px] font-mono text-zibara-cream/60">
                        {formatPrice(commerce.expressFeePerUnit, 'USD')} per piece × {cartCount}
                      </p>
                    )}
                    {!expressEligible && (
                      <p className="mt-2 text-[10px] font-mono text-zibara-cream/60">
                        One or more pieces in your bag can&apos;t be made express.
                      </p>
                    )}
                  </div>
                )}

                <div className="border-t border-zibara-cream/10 pt-4 flex justify-between text-[11px] font-mono text-zibara-cream">
                  <span className="uppercase tracking-wider">Total</span>
                  <span className="price-text">{formatPrice(displayTotal, selectedCurrency) || ' '}</span>
                </div>
                <p className="text-[9px] font-mono text-zibara-cream/50 leading-relaxed">
                  Discounts and destination-based shipping are finalised securely at checkout.
                </p>

                <Link
                  href="/checkout"
                  className="block w-full mt-6 py-4 border border-zibara-cream/35 text-[10px] tracking-[0.4em] uppercase font-mono text-zibara-cream/80 text-center hover:bg-zibara-cream hover:text-zibara-black hover:border-zibara-cream transition-[background-color,color,border-color] duration-300"
                >
                  Proceed to Checkout
                </Link>

                <Link
                  href="/shop"
                  className="block w-full text-center py-2 text-[9px] tracking-widest font-mono text-zibara-cream/65 hover:text-zibara-cream transition-colors uppercase"
                >
                  Continue shopping
                </Link>
              </div>

              {/* Assurances */}
              <div className="mt-6 space-y-2">
                {[
                  'Secure payment',
                  'Free returns within 14 days',
                  'Crafted with intention',
                ].map((line) => (
                  <p key={line} className="text-[9px] font-mono text-zibara-cream/60 tracking-wider">— {line}</p>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
