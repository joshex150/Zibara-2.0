import { convertFromUSD } from '@/lib/money';

export type GatewayId = 'paystack' | 'flutterwave';

export type GatewayDefinition = {
  id: GatewayId;
  label: string;
  description: string;
  // Secret that must be present on the server for this gateway to charge.
  secretEnv: string;
  // Extra secrets the gateway needs to be fully operational (webhooks).
  optionalEnv?: string[];
};

export const PAYMENT_GATEWAYS: GatewayDefinition[] = [
  { id: 'paystack', label: 'Paystack', description: 'Card (including international cards), bank transfer, USSD', secretEnv: 'PAYSTACK_SECRET_KEY' },
  { id: 'flutterwave', label: 'Flutterwave', description: 'Card, bank transfer, USSD', secretEnv: 'FLUTTERWAVE_SECRET_KEY', optionalEnv: ['FLUTTERWAVE_SECRET_HASH'] },
];

export const GATEWAY_IDS = PAYMENT_GATEWAYS.map((gateway) => gateway.id);

export function gatewayLabel(id?: string) {
  return PAYMENT_GATEWAYS.find((gateway) => gateway.id === id)?.label
    || ({ test: 'Test Checkout' } as Record<string, string>)[String(id || '').toLowerCase()]
    || id
    || 'Payment';
}

// Paystack presents every transaction in the currency the merchant account
// settles in — it is not a multi-currency gateway with a per-checkout choice.
// A Nigerian business charges NGN, international customers included: with
// international payments enabled, a foreign card is accepted against an NGN
// charge and the customer's own bank converts it and sets that rate. USD is
// the one alternative, and only once USD payments have been enabled on the
// Paystack dashboard, at which point the account settles USD instead.
export const PAYSTACK_SETTLEMENT_CURRENCIES = ['NGN', 'USD'] as const;
export type PaystackSettlementCurrency = (typeof PAYSTACK_SETTLEMENT_CURRENCIES)[number];
export const DEFAULT_PAYSTACK_SETTLEMENT_CURRENCY: PaystackSettlementCurrency = 'NGN';

export type GatewayConfig = {
  paystackEnabled?: boolean;
  flutterwaveEnabled?: boolean;
  paystackSettlementCurrency?: string;
};

export function paystackSettlementCurrency(config: GatewayConfig | null | undefined): PaystackSettlementCurrency {
  const value = String(config?.paystackSettlementCurrency || '').trim().toUpperCase();
  return (PAYSTACK_SETTLEMENT_CURRENCIES as readonly string[]).includes(value)
    ? value as PaystackSettlementCurrency
    : DEFAULT_PAYSTACK_SETTLEMENT_CURRENCY;
}

/** What a gateway will actually put on the customer's card. */
export type GatewayCharge = { currency: string; amount: number; digits: number };

export type ChargeableQuote = { currency: string; total: number; currencyDigits: number; baseTotal: number };

/**
 * Re-expresses a quote as the charge Paystack will present. A quote already
 * priced in the settlement currency is charged verbatim — never a re-derived
 * conversion of itself — so the customer pays exactly the total they were
 * shown. Any other quote currency is converted from the quote's base USD
 * total at the settlement currency's stored rate, because Paystack would
 * reject the charge outright in a currency the account does not settle.
 */
export function paystackChargeFor(quote: ChargeableQuote, settlement: { currency: string; rate: number; digits: number }): GatewayCharge {
  const currency = String(settlement.currency).trim().toUpperCase();
  if (String(quote.currency).trim().toUpperCase() === currency) {
    return { currency, amount: Number(quote.total), digits: Number(quote.currencyDigits ?? settlement.digits) };
  }
  return { currency, amount: convertFromUSD(Number(quote.baseTotal), settlement.rate, settlement.digits), digits: settlement.digits };
}

export function isGatewayConfigured(id: GatewayId) {
  const definition = PAYMENT_GATEWAYS.find((gateway) => gateway.id === id);
  return Boolean(definition && process.env[definition.secretEnv]?.trim());
}

export function isGatewayEnabled(config: GatewayConfig | null | undefined, id: GatewayId) {
  const enabled = id === 'paystack' ? config?.paystackEnabled : config?.flutterwaveEnabled;
  return enabled !== false;
}

/**
 * Per-checkout facts the gateway status depends on. `paystackCharge` is the
 * resolved Paystack charge for the quote in hand, or null when it could not be
 * priced (no stored rate for the settlement currency). Leave it undefined
 * outside a checkout — the admin dashboard, for instance — where there is no
 * quote to price.
 */
export type GatewayContext = { paystackCharge?: GatewayCharge | null };

export type GatewayStatus = {
  id: GatewayId;
  label: string;
  description: string;
  enabled: boolean;
  configured: boolean;
  available: boolean;
  /** The charge this gateway would present, when it has been resolved. */
  charge?: GatewayCharge;
  /** Why customers cannot see this gateway, for the admin dashboard. */
  blockedReason?: string;
};

export function describeGateway(config: GatewayConfig | null | undefined, id: GatewayId, context: GatewayContext = {}): GatewayStatus {
  const definition = PAYMENT_GATEWAYS.find((gateway) => gateway.id === id)!;
  const enabled = isGatewayEnabled(config, id);
  const configured = isGatewayConfigured(id);
  const charge = id === 'paystack' ? context.paystackCharge : undefined;
  const priceable = charge !== null;
  const available = enabled && configured && priceable;
  let blockedReason: string | undefined;
  if (!enabled) blockedReason = 'Turned off in this dashboard.';
  else if (!configured) blockedReason = `${definition.secretEnv} is not set on the server.`;
  else if (!priceable) blockedReason = `No active exchange rate is stored for ${paystackSettlementCurrency(config)}, so this charge cannot be priced.`;
  return { id, label: definition.label, description: definition.description, enabled, configured, available, charge: charge || undefined, blockedReason };
}

export function describeGateways(config: GatewayConfig | null | undefined, context: GatewayContext = {}) {
  return GATEWAY_IDS.map((id) => describeGateway(config, id, context));
}

/** Gateways a customer may actually pick for this checkout, in display order. */
export function availableGateways(config: GatewayConfig | null | undefined, context: GatewayContext = {}) {
  return describeGateways(config, context)
    .filter((gateway) => gateway.available)
    .map(({ id, label, description, charge }) => ({ id, label, description, charge }));
}

export function isGatewayAvailable(config: GatewayConfig | null | undefined, id: GatewayId, context: GatewayContext = {}) {
  return describeGateway(config, id, context).available;
}
