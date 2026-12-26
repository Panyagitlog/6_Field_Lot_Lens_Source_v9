import type { MailApp } from './apps';
import type { Student } from './bulk-engine';

export interface Imported { students: Student[]; columns: string[]; error?: string }

/** CSV or pasted cells. Quoted cells may contain commas and line breaks. */
export function parseCsv(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, ''), first = input.split(/\r?\n/, 1)[0];
  const separator = !first.includes(',') && first.includes('\t') ? '\t' : !first.includes(',') && first.includes(';') ? ';' : ',';
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  const endRow = () => { row.push(cell.trim()); if (row.some(Boolean)) rows.push(row); row = []; cell = ''; };
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) { if (c !== '"') cell += c; else if (input[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (c === separator) { row.push(cell.trim()); cell = ''; }
    else if (c === '\n') endRow();
    else if (c !== '\r') cell += c;
  }
  endRow();
  return rows;
}

const identifier: Record<MailApp['id'], RegExp> = { enrollment: /enroll?ment/, jain_certificate: /regist(er|ration)/, stipend_payslip: /maxus/ };
export function toStudents(rows: string[][], app: MailApp): Imported {
  const find = (row: string[], test: RegExp) => row.findIndex(h => test.test(h.toLowerCase()));
  // Registers often start with a title, so look for the headings in the first rows.
  const at = rows.slice(0, 15).findIndex(r => find(r, identifier[app.id]) >= 0 && find(r, /e-?mail/) >= 0 && find(r, /name/) >= 0);
  if (at < 0) return { students: [], columns: [], error: `No heading row found. The file needs columns for ${app.identifier}, Student Name and Email.` };
  const head = rows[at], id = find(head, identifier[app.id]), email = find(head, /e-?mail/);
  const student = find(head, /(student|trainee|candidate|full).*name/), name = student >= 0 ? student : find(head, /name/);
  const whatsapp = find(head, /whatsapp/), mobile = whatsapp >= 0 ? whatsapp : find(head, /mobile|phone/);
  const students = rows.slice(at + 1).filter(r => r.some(Boolean)).map(r => ({
    enrollmentNo: r[id] || '', name: r[name] || '', email: r[email] || '', whatsappMobile: mobile >= 0 ? r[mobile] || '' : '',
    fields: Object.fromEntries(head.map((h, i) => [h, r[i] || ''] as const).filter(([h]) => h)),
  }));
  return { students, columns: head.filter(Boolean), error: students.length ? undefined : 'The file has headings but no students.' };
}
