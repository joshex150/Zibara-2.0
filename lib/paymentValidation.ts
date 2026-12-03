export type GatewayTransaction = {
  id: string | number;
  tx_ref?: string;
  charged_amount?: number;
  amount?: number;
  currency?: string;
  customer?: { email?: string };
};

export type ExpectedPayment = {
  reference: string;
  total: number;
  currency: string;
  currencyDigits: number;
  customerEmail: string;
};

export function assertPaymentMatches(transaction: GatewayTransaction, expected: ExpectedPayment) {
  if (String(transaction.tx_ref || '') !== expected.reference) throw new Error('Payment reference does not match this order.');
  // charged_amount includes the gateway fee whenever the Flutterwave account
  // passes fees on to the customer, so the quote is validated against amount —
  // the value the payment was initialized with. charged_amount is only checked
  // as a floor, to reject partial payments.
  const paidAmount = Number(transaction.amount ?? transaction.charged_amount);
  const chargedAmount = Number(transaction.charged_amount ?? paidAmount);
  const minorUnitFactor = 10 ** expected.currencyDigits;
  const toMinorUnits = (value: number) => Math.round(value * minorUnitFactor);
  if (
    !Number.isFinite(paidAmount)
    || !Number.isFinite(chargedAmount)
    || String(transaction.currency || '').toUpperCase() !== expected.currency.toUpperCase()
    || toMinorUnits(paidAmount) !== toMinorUnits(expected.total)
    || toMinorUnits(chargedAmount) < toMinorUnits(expected.total)
  ) {
    throw new Error('Paid amount or currency does not match the checkout quote.');
  }
  if (String(transaction.customer?.email || '').trim().toLowerCase() !== expected.customerEmail.trim().toLowerCase()) {
    throw new Error('Payment customer does not match this order.');
  }
}
