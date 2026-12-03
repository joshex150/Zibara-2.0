import CheckoutClient from './CheckoutClient';

// Rendered straight away (no client-only loader): the form needs nothing from
// the browser, and the order summary waits for the saved bag on its own.
export default function CheckoutPage() {
  return <CheckoutClient />;
}
