import type { CSSProperties } from 'react';

const MULTI_PATTERN = /multi|rainbow|assorted|mixed/i;

// Swatch background for a product color option. Colors named "Multicolour",
// "Rainbow", "Assorted", etc. render a colour wheel instead of their stored
// hex (admins usually save those as white/black, which misleads shoppers).
export function getSwatchStyle(name: string, hex?: string): CSSProperties {
  if (MULTI_PATTERN.test(name)) {
    return {
      background:
        'conic-gradient(#e63946, #f4a261, #ffd166, #7cb518, #2a9d8f, #457b9d, #8338ec, #e63946)',
    };
  }
  return { backgroundColor: hex || '#000000' };
}
