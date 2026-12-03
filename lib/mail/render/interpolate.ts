// {{firstName}} or {{firstName|there}}, where the part after the bar is used
// when the value is missing. Newsletter signups often only have an address.
const PLACEHOLDER = /\{\{\s*(\w+)\s*(?:\|([^{}]*))?\}\}/g;

export type TemplateVars = Record<string, string | number | undefined | null>;

export const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>'"]/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
}[character] as string));

const present = (value: TemplateVars[string]) => value !== undefined && value !== null && String(value).trim() !== '';

export function interpolateText(template: string, vars: TemplateVars): string {
  return template.replace(PLACEHOLDER, (_, key: string, fallback?: string) => (present(vars[key]) ? String(vars[key]) : (fallback ?? '')));
}

// Runs over HTML that is already safe, so only substituted values get escaped.
// A fallback is part of the escaped template and stays as it is.
export function interpolateHtml(template: string, vars: TemplateVars): string {
  return template.replace(PLACEHOLDER, (_, key: string, fallback?: string) => (present(vars[key]) ? escapeHtml(vars[key]) : (fallback ?? '')));
}

export function findPlaceholders(template: string): string[] {
  return [...template.matchAll(PLACEHOLDER)].map((match) => match[1]);
}

export function unknownPlaceholders(template: string, allowed: readonly string[]): string[] {
  return [...new Set(findPlaceholders(template).filter((name) => !allowed.includes(name)))];
}

// Subjects and addresses end up in mail headers, where a line break would let a
// value add headers of its own.
export function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}
