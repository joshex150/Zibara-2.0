'use client';

import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, ReactNode } from 'react';
import { useIsomorphicLayoutEffect } from '@/lib/useIsomorphicLayoutEffect';
import { COUNTRY_COOKIE, getCurrencyForCountry } from '@/lib/geoCurrency';
import { formatMoney, getCurrencyDigits } from '@/lib/money';
import { convertProductPrice } from '@/lib/productPricing';

export interface Currency {
  code: string;
  name: string;
  symbol: string;
  rate: number; // Rate relative to base currency (USD)
  nairaRate?: number | null; // Naira per unit, for naira-priced products
  isDefault?: boolean;
  decimalPlaces?: number;
}

interface CurrencyContextType {
  selectedCurrency: string;
  setSelectedCurrency: (currency: string) => void;
  currencies: Currency[];
  getCurrency: (code: string) => Currency | undefined;
  convertPrice: (price: number, fromCurrency?: string) => number;
  formatPrice: (price: number, fromCurrency?: string) => string;
  refreshRates: () => Promise<void>;
  isReady: boolean;
  formatAmount: (amount: number, currency: string, digits?: number) => string;
}

const CurrencyContext = createContext<CurrencyContextType | undefined>(undefined);

const CURRENT_CURRENCY_KEY = 'zibara_currency_current';
const MANUAL_CURRENCY_KEY = 'zibara_currency';

function getFallbackCurrency(currencies: Currency[]): string {
  const codes = currencies.map((currency) => currency.code);
  return codes.includes('USD')
    ? 'USD'
    : currencies.find((currency) => currency.isDefault)?.code || codes[0] || '';
}

function getManualCurrency(currencies: Currency[]): string | null {
  if (typeof window === 'undefined') return null;
  const saved = localStorage.getItem(MANUAL_CURRENCY_KEY);
  return saved && currencies.some((currency) => currency.code === saved) ? saved : null;
}

// The currency this browser last shopped in, whether detected or chosen.
function getRememberedCurrency(currencies: Currency[]): string | null {
  if (typeof window === 'undefined') return null;
  const saved = localStorage.getItem(CURRENT_CURRENCY_KEY);
  return saved && currencies.some((currency) => currency.code === saved) ? saved : null;
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/([.$?*|{}()[\]\\/+^])/g, '\\$1') + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : null;
}

// The currency for the country the edge (Vercel / Cloudflare / Netlify) put
// in a cookie — available synchronously, with no detection round trip.
function getEdgeCurrency(currencies: Currency[]): string | null {
  const currency = getCurrencyForCountry(readCookie(COUNTRY_COOKIE));
  return currency && currencies.some((item) => item.code === currency) ? currency : null;
}

// What can be decided without the network: a manual choice, then the
// currency this browser last used, then the edge country.
function getImmediateCurrency(currencies: Currency[]): string | null {
  return getManualCurrency(currencies) || getRememberedCurrency(currencies) || getEdgeCurrency(currencies);
}

async function detectCurrency(currencies: Currency[], fallback = getFallbackCurrency(currencies)): Promise<string> {
  try {
    const response = await fetch('/api/currency/detect', { cache: 'no-store' });
    if (!response.ok) return fallback;

    const data = await response.json();
    const detected = typeof data.currency === 'string' ? data.currency : null;
    return detected && currencies.some((currency) => currency.code === detected)
      ? detected
      : fallback;
  } catch (error) {
    console.error('Error detecting currency from IP:', error);
    return fallback;
  }
}

export function CurrencyProvider({ children, initialCurrencies = [] }: { children: ReactNode; initialCurrencies?: Currency[] }) {
  const [selectedCurrency, setSelectedCurrencyState] = useState<string>('');
  const [currencies, setCurrencies] = useState<Currency[]>(initialCurrencies);
  const [isInitialized, setIsInitialized] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const initializeCurrency = async (availableCurrencies: Currency[]) => {
    if (!availableCurrencies.length) {
      setSelectedCurrencyState('');
      return;
    }

    const manualCurrency = getManualCurrency(availableCurrencies);
    if (manualCurrency) {
      setSelectedCurrencyState(manualCurrency);
      return;
    }
    // The edge already knows the visitor's country: trust it and skip IP
    // detection entirely.
    const edgeCurrency = getEdgeCurrency(availableCurrencies);
    if (edgeCurrency) {
      setSelectedCurrencyState(edgeCurrency);
      return;
    }
    // Price returning visitors straight away in the currency they last had,
    // rather than leaving prices blank until IP detection answers; detection
    // still runs and only changes it if the visitor's location has.
    const remembered = getRememberedCurrency(availableCurrencies);
    if (remembered) setSelectedCurrencyState(remembered);
    setSelectedCurrencyState(await detectCurrency(availableCurrencies, remembered || undefined));
  };

  // Fetch currency rates from API, then let the footer selector use the
  // visitor's IP currency unless they previously made a manual selection.
  const refreshRates = async () => {
    setIsLoading(true);
    try {
      const response = await fetch('/api/currency/rates');
      if (response.ok) {
        const data = await response.json();
        if (data.success && data.rates && data.rates.length > 0) {
          setCurrencies(data.rates);
          await initializeCurrency(data.rates);
        } else {
          setCurrencies([]);
          setSelectedCurrencyState('');
        }
      } else {
        setCurrencies([]);
        setSelectedCurrencyState('');
      }
    } catch (error) {
      console.error('Error fetching currency rates:', error);
      setCurrencies([]);
      setSelectedCurrencyState('');
    } finally {
      setIsLoading(false);
      setIsInitialized(true);
    }
  };

  // Before the first client paint, apply whatever currency is known without
  // the network, so prices render straight away instead of popping in after
  // detection. (The server can't know it: pages are cached and shared.)
  useIsomorphicLayoutEffect(() => {
    if (!initialCurrencies.length) return;
    const immediate = getImmediateCurrency(initialCurrencies);
    if (immediate) setSelectedCurrencyState(immediate);
  // Runs once against the server snapshot it mounted with.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const initialize = async () => {
      if (initialCurrencies.length) {
        await initializeCurrency(initialCurrencies);
        setIsLoading(false);
        setIsInitialized(true);
      } else {
        await refreshRates();
      }
    };

    initialize();
  // Initial currency configuration is an immutable server snapshot for this mount.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Lets prices ease in once the currency is known (see .price-text).
  useIsomorphicLayoutEffect(() => {
    if (selectedCurrency) document.documentElement.setAttribute('data-currency-ready', '');
  }, [selectedCurrency]);

  // Keep the effective site-wide currency available to the rest of the app.
  useEffect(() => {
    if (isInitialized && selectedCurrency) {
      localStorage.setItem(CURRENT_CURRENCY_KEY, selectedCurrency);
      document.cookie = `${CURRENT_CURRENCY_KEY}=${encodeURIComponent(selectedCurrency)}; path=/; max-age=31536000; samesite=lax`;
    }
  }, [selectedCurrency, isInitialized]);

  const setSelectedCurrency = useCallback((currency: string) => {
    if (!currencies.some((item) => item.code === currency)) {
      console.warn(`Currency ${currency} not found in available currencies`);
      return;
    }

    // This function is called by the footer selector, so selections made here
    // are treated as deliberate user preferences.
    localStorage.setItem(MANUAL_CURRENCY_KEY, currency);
    setSelectedCurrencyState(currency);
  }, [currencies]);

  const getCurrency = useCallback((code: string): Currency | undefined => {
    return currencies.find((currency) => currency.code === code);
  }, [currencies]);

  const convertPrice = useCallback((price: number, fromCurrency: string = 'USD'): number => {
    if (fromCurrency === selectedCurrency) return price;
    const to = getCurrency(selectedCurrency);
    // Naira amounts are naira-priced products, which convert at the store's
    // naira pricing rate rather than the market rate USD prices use.
    if (fromCurrency === 'NGN') return to ? convertProductPrice(price, 'NGN', to) : price;
    const from = getCurrency(fromCurrency);

    if (!from || !to) return price;

    if (fromCurrency === 'USD') {
      return price * to.rate;
    }

    const priceInUSD = price / from.rate;
    return priceInUSD * to.rate;
  }, [getCurrency, selectedCurrency]);

  const formatPrice = useCallback((price: number, fromCurrency: string = 'USD'): string => {
    const convertedPrice = convertPrice(price, fromCurrency);
    const currency = getCurrency(selectedCurrency);

    if (!currency || !Number.isFinite(convertedPrice)) return '';

    return formatMoney(convertedPrice, currency.code, currency.decimalPlaces ?? getCurrencyDigits(currency.code));
  }, [convertPrice, getCurrency, selectedCurrency]);

  const formatAmount = useCallback((amount: number, currency: string, digits?: number) =>
    `${formatMoney(amount, currency, digits)} ${currency}`, []);

  const isReady = isInitialized && !isLoading && currencies.length > 0 && Boolean(selectedCurrency);
  const value = useMemo(() => ({
    selectedCurrency,
    setSelectedCurrency,
    currencies,
    getCurrency,
    convertPrice,
    formatPrice,
    refreshRates,
    isReady,
    formatAmount,
  // refreshRates is a plain function re-created each render but only ever
  // called imperatively, so it doesn't need to invalidate the value.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [selectedCurrency, setSelectedCurrency, currencies, getCurrency, convertPrice, formatPrice, isReady, formatAmount]);

  return (
    <CurrencyContext.Provider value={value}>
      {children}
    </CurrencyContext.Provider>
  );
}

export function useCurrency() {
  const context = useContext(CurrencyContext);
  if (context === undefined) {
    throw new Error('useCurrency must be used within a CurrencyProvider');
  }
  return context;
}
