import type { ImportRow } from '@/lib/mail/contacts';

/** Parses CSV text, including quoted fields with commas, quotes and line breaks. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"' && field === '') {
      quoted = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      row.push(field);
      if (row.some((value) => value.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }
  row.push(field);
  if (row.some((value) => value.trim() !== '')) rows.push(row);
  return rows;
}

const HEADER_ALIASES: Record<string, keyof ImportRow> = {
  email: 'email', 'email address': 'email', 'e-mail': 'email',
  firstname: 'firstName', 'first name': 'firstName', first_name: 'firstName', name: 'firstName',
  lastname: 'lastName', 'last name': 'lastName', last_name: 'lastName', surname: 'lastName',
  tags: 'tags', tag: 'tags',
};

/** Accepts a sheet with headers in any order, or a bare column of addresses. */
export function csvToImportRows(input: string): ImportRow[] {
  const rows = parseCsv(input);
  if (!rows.length) return [];
  const headers = rows[0].map((cell) => HEADER_ALIASES[cell.trim().toLowerCase()]);
  const hasHeader = headers.includes('email');
  const columns = hasHeader ? headers : (['email', 'firstName', 'lastName', 'tags'] as Array<keyof ImportRow>);
  return (hasHeader ? rows.slice(1) : rows).map((cells) => {
    const row: ImportRow = { email: '' };
    columns.forEach((column, index) => {
      const value = cells[index]?.trim();
      if (!column || !value) return;
      if (column === 'tags') row.tags = value.split(/[;|]/).map((tag) => tag.trim()).filter(Boolean);
      else row[column] = value;
    });
    return row;
  });
}

// A cell starting with one of these runs as a formula when the file is opened
// in a spreadsheet, and names and addresses come from strangers on the internet.
function neutralize(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export function toCsv(rows: Array<Array<string | number | null | undefined>>): string {
  return `${rows.map((row) => row.map((cell) => {
    const value = neutralize(String(cell ?? ''));
    return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  }).join(',')).join('\r\n')}\r\n`;
}
