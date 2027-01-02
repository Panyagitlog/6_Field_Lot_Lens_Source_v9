import { parseCsv } from './table';
import * as XLSX from 'xlsx';

export interface BroadcastContact {
  row: number;
  email: string;
  name: string;
  fields: Record<string, string>;
  consentedAt: string | null;
  issue?: string;
}

export interface BroadcastImport {
  contacts: BroadcastContact[];
  columns: string[];
  error?: string;
}

const normalize = (value: string) => value.trim().toLowerCase().replace(/[\s-]+/g, '_');
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const CONSENT = new Set(['consented_at', 'consent_date', 'opted_in_at', 'opt_in_date', 'marketing_consent_date']);

export function parseBroadcastCsv(text: string): BroadcastImport {
  return parseBroadcastRows(parseCsv(text));
}

export function parseBroadcastWorkbook(buffer: ArrayBuffer): BroadcastImport {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!firstSheet) return { contacts: [], columns: [], error: 'The workbook has no audience sheet.' };
  const data = XLSX.utils.sheet_to_json<unknown[]>(firstSheet, { header: 1, raw: true, defval: '' });
  const headerAt = data.slice(0, 15).findIndex(row =>
    row.some(value => normalize(String(value ?? '')) === 'email') &&
    row.some(value => CONSENT.has(normalize(String(value ?? '')))),
  );
  const consentAt = headerAt < 0 ? -1 : data[headerAt].findIndex(value => CONSENT.has(normalize(String(value ?? ''))));
  return parseBroadcastRows(data.map(row => row.map((value, column) => column === consentAt ? consentDateText(value) : cellText(value))));
}

function parseBroadcastRows(data: string[][]): BroadcastImport {
  const at = data.slice(0, 15).findIndex(row => row.some(h => normalize(h) === 'email') && row.some(h => CONSENT.has(normalize(h))));
  if (at < 0) return { contacts: [], columns: [], error: 'Audience file needs an Email column and a consented_at date column.' };

  const head = data[at], emailAt = head.findIndex(h => normalize(h) === 'email'), consentAt = head.findIndex(h => CONSENT.has(normalize(h)));
  const nameAt = head.findIndex(h => ['name', 'full_name', 'contact_name'].includes(normalize(h)));
  const columns = head.map(h => h.trim()).filter(Boolean);
  const seen = new Set<string>();
  const contacts = data.slice(at + 1).filter(row => row.some(Boolean)).map((row, index) => {
    const email = (row[emailAt] || '').trim().toLowerCase();
    const name = (nameAt >= 0 ? row[nameAt] || '' : '').trim();
    const fields = Object.fromEntries(head.map((h, i) => [h.trim(), row[i] || '']).filter(([key]) => key));
    fields.Email = email;
    fields.Name = name;
    fields['Student Name'] = name;

    const rawConsent = (row[consentAt] || '').trim();
    const date = /^\d{4}-\d{2}-\d{2}(?:[Tt ][0-9:.+-]+Z?)?$/.test(rawConsent) ? Date.parse(rawConsent) : NaN;
    const consentedAt = Number.isFinite(date) && date <= Date.now() ? new Date(date).toISOString() : null;
    let issue: string | undefined;
    if (!EMAIL.test(email)) issue = 'Invalid email address';
    else if (!rawConsent || !Number.isFinite(date)) issue = 'No valid opt-in date';
    else if (date > Date.now()) issue = 'Opt-in date is in the future';
    else if (seen.has(email)) issue = 'Duplicate address in this CSV';
    if (email) seen.add(email);
    return { row: index + 1, email, name, fields, consentedAt, issue };
  });

  if (!contacts.length) return { contacts: [], columns, error: 'The CSV has headings but no contacts.' };
  if (contacts.length > 100000) return { contacts: [], columns, error: 'A campaign can contain at most 100,000 contacts.' };
  return { contacts, columns };
}

function cellText(value: unknown): string {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : '';
  return value == null ? '' : String(value);
}

function consentDateText(value: unknown): string {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : '';
  if (typeof value !== 'number') return cellText(value);
  const date = XLSX.SSF.parse_date_code(value);
  return date ? `${String(date.y).padStart(4, '0')}-${String(date.m).padStart(2, '0')}-${String(date.d).padStart(2, '0')}` : String(value);
}

export function createBroadcastTemplate(): XLSX.WorkBook {
  const workbook = XLSX.utils.book_new();
  const audience = XLSX.utils.aoa_to_sheet([['Email', 'Name', 'consented_at', 'Course']]);
  audience['!cols'] = [{ wch: 34 }, { wch: 26 }, { wch: 22 }, { wch: 24 }];
  XLSX.utils.book_append_sheet(workbook, audience, 'Audience');
  const instructions = XLSX.utils.aoa_to_sheet([
    ['Mail Studio Broadcast Audience Template'],
    ['Column', 'Required', 'What to enter'],
    ['Email', 'Yes', 'Contact email address. Duplicate and invalid addresses are held.'],
    ['Name', 'No', 'Used by the {{Name}} message placeholder.'],
    ['consented_at', 'Yes', 'Date the contact opted in, in YYYY-MM-DD format. Must be in the past.'],
    ['Course', 'No', 'Example custom field. Add more columns to use them as {{Column Name}} placeholders.'],
    [],
    ['Only contact people who explicitly opted in. Never use purchased or scraped lists.'],
  ]);
  instructions['!cols'] = [{ wch: 24 }, { wch: 14 }, { wch: 88 }];
  XLSX.utils.book_append_sheet(workbook, instructions, 'Instructions');
  return workbook;
}
