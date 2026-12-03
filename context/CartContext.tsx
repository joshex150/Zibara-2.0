'use client';

import React, { createContext, useCallback, useContext, useState, useEffect, ReactNode, useMemo, useRef } from 'react';
import toast from 'react-hot-toast';
import type { ProductPriceCurrency } from '@/lib/productPricing';
import { track } from '@/lib/analytics/client/tracker';

export interface CartItem {
  id: string;
  name: string;
  price: number;
  // Carts saved before naira pricing have no currency; those lines are USD.
  priceCurrency?: ProductPriceCurrency;
  size: string;
  color?: string;
  quantity: number;
  image: string;
  expressProductionEligible?: boolean;
}

interface CartContextType {
  cart: CartItem[];
  addToCart: (item: Omit<CartItem, 'quantity'>, quantity?: number) => void;
  removeFromCart: (id: string, size: string, color?: string) => void;
  updateQuantity: (id: string, size: string, quantity: number, color?: string) => void;
  clearCart: () => void;
  cartCount: number;
  /** False until the saved cart has been read from this browser. */
  ready: boolean;
  express: boolean;
  expressEligible: boolean;
  setExpress: (enabled: boolean) => void;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

export function CartProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [isInitialized, setIsInitialized] = useState(false);
  const [express, setExpressState] = useState(false);
  // The cart as last rendered, so a removal can say what was removed.
  const cartRef = useRef(cart);
  useEffect(() => { cartRef.current = cart; }, [cart]);

  // Load cart from localStorage on mount
  useEffect(() => {
    const savedCart = localStorage.getItem('zibara_cart');
    if (savedCart) {
      try {
        const parsed = JSON.parse(savedCart);
        if (Array.isArray(parsed)) setCart(parsed);
      } catch {
        localStorage.removeItem('zibara_cart');
      }
    }
    setExpressState(localStorage.getItem('zibara_express') === 'true');
    setIsInitialized(true);
  }, []);

  // Save cart to localStorage whenever it changes
  useEffect(() => {
    if (isInitialized) {
      localStorage.setItem('zibara_cart', JSON.stringify(cart));
    }
  }, [cart, isInitialized]);

  const expressEligible = cart.length > 0 && cart.every((item) => item.expressProductionEligible !== false);

  useEffect(() => {
    if (!isInitialized) return;
    if (express && !expressEligible) {
      setExpressState(false);
      localStorage.setItem('zibara_express', 'false');
      toast.error('one or more items in the cart is not eligible for express');
    } else {
      localStorage.setItem('zibara_express', String(express));
    }
  }, [express, expressEligible, isInitialized]);

  const setExpress = useCallback((enabled: boolean) => {
    if (enabled && !expressEligible) {
      toast.error('one or more items in the cart is not eligible for express');
      return;
    }
    setExpressState(enabled);
  }, [expressEligible]);

  const addToCart = useCallback((item: Omit<CartItem, 'quantity'>, quantity = 1) => {
    const safeQuantity = Math.max(1, Math.floor(Number(quantity) || 1));
    track('add_to_cart', { productId: item.id, name: item.name, size: item.size, color: item.color, price: item.price, currency: item.priceCurrency || 'USD', qty: safeQuantity });
    setCart((prevCart) => {
      const itemColor = item.color ?? '';
      const existingItem = prevCart.find(
        (cartItem) =>
          cartItem.id === item.id &&
          cartItem.size === item.size &&
          (cartItem.color ?? '') === itemColor
      );

      if (existingItem) {
        return prevCart.map((cartItem) =>
          cartItem.id === item.id &&
          cartItem.size === item.size &&
          (cartItem.color ?? '') === itemColor
            ? { ...cartItem, quantity: cartItem.quantity + safeQuantity }
            : cartItem
        );
      }

      return [...prevCart, { ...item, quantity: safeQuantity }];
    });
  }, []);

  const removeFromCart = useCallback((id: string, size: string, color?: string) => {
    const itemColor = color ?? '';
    const removed = cartRef.current.find((item) => item.id === id && item.size === size && (item.color ?? '') === itemColor);
    if (removed) track('remove_from_cart', { productId: id, name: removed.name, size, color, qty: removed.quantity });
    setCart((prevCart) =>
      prevCart.filter(
        (item) =>
          !(
            item.id === id &&
            item.size === size &&
            (item.color ?? '') === itemColor
          )
      )
    );
  }, []);

  const updateQuantity = useCallback((id: string, size: string, quantity: number, color?: string) => {
    if (quantity <= 0) {
      removeFromCart(id, size, color);
      return;
    }

    const itemColor = color ?? '';
    const line = cartRef.current.find((item) => item.id === id && item.size === size && (item.color ?? '') === itemColor);
    if (line && line.quantity !== quantity) track('cart_quantity', { productId: id, name: line.name, size, from: line.quantity, to: quantity });
    setCart((prevCart) =>
      prevCart.map((item) =>
        item.id === id && item.size === size && (item.color ?? '') === itemColor
          ? { ...item, quantity }
          : item
      )
    );
  }, [removeFromCart]);

  const clearCart = useCallback(() => {
    setCart([]);
    setExpressState(false);
  }, []);

  const cartCount = useMemo(() => cart.reduce((count, item) => count + item.quantity, 0), [cart]);

  const value = useMemo(() => ({
    cart,
    addToCart,
    removeFromCart,
    updateQuantity,
    clearCart,
    cartCount,
    ready: isInitialized,
    express,
    expressEligible,
    setExpress,
  }), [addToCart, cart, cartCount, clearCart, express, expressEligible, isInitialized, removeFromCart, setExpress, updateQuantity]);

  return (
    <CartContext.Provider value={value}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const context = useContext(CartContext);
  if (context === undefined) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
}
