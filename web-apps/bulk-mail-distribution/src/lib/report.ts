import * as XLSX from 'xlsx';
import { saveMailBook } from '../../../../src/features/accelerate/mailWorkbook.js';
import type { MailApp } from './apps';
import type { Row, Status } from './server';
import { CHECKS, type Checked } from './validate';

export const STATUS: Record<Status, { label: string; tone: string }> = {
  delivered: { label: 'Delivered', tone: 'good' }, sent: { label: 'Sent', tone: 'info' }, delayed: { label: 'Delayed', tone: 'warn' },
  bounced: { label: 'Bounced', tone: 'bad' }, complained: { label: 'Marked as spam', tone: 'bad' }, failed: { label: 'Not sent', tone: 'bad' },
  unknown: { label: 'Unconfirmed', tone: 'warn' }, sending: { label: 'Sending', tone: 'info' }, queued: { label: 'Waiting', tone: 'mute' },
  held: { label: 'Held', tone: 'mute' }, cancelled: { label: 'Cancelled', tone: 'mute' },
};
const time = (v: string | null) => v ? new Date(v).toLocaleString() : '';
const today = () => new Date().toISOString().slice(0, 10);
type Record_ = Record<string, string | number>;
function book(sheets: [string, Record_[], string[]][], file: string) {
  const wb = XLSX.utils.book_new();
  for (const [name, rows, header] of sheets) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows, { header }), name);
  saveMailBook(XLSX, wb, file);
}

export function sheets(app: MailApp, name: string, rows: Row[], tracked: boolean): [string, Record_[], string[]][] {
  const header = ['Row', app.identifier, 'Student Name', 'Email', 'PDF', 'Status', 'Reason', 'Sent At', 'Delivered At', 'Provider ID'];
  const line = (r: Row): Record_ => ({ Row: r.row_no, [app.identifier]: r.identifier, 'Student Name': r.student_name, Email: r.email, PDF: r.file_name, Status: STATUS[r.status].label, Reason: r.detail || '', 'Sent At': time(r.sent_at), 'Delivered At': time(r.delivered_at), 'Provider ID': r.provider_id || '' });
  const of = (...s: Status[]) => rows.filter(r => s.includes(r.status)).map(line);
  const summary: Record_[] = [{ Item: 'Campaign', Value: name }, { Item: 'Application', Value: app.title }, { Item: 'Report made', Value: new Date().toLocaleString() }, { Item: 'Total rows', Value: rows.length },
    ...(Object.keys(STATUS) as Status[]).map(s => ({ Item: STATUS[s].label, Value: rows.filter(r => r.status === s).length })),
    { Item: 'Note', Value: tracked ? '"Delivered" means the student\'s mail server accepted the letter. "Sent" is still waiting for that confirmation.' : 'Delivery and bounce tracking was not installed for this send. "Sent" means only that the mail provider accepted the letter.' }];
  return [['Summary', summary, ['Item', 'Value']], ['All Letters', rows.map(line), header], ['Delivered', of('delivered'), header], ['Sent, not confirmed', of('sent', 'delayed'), header], ['Bounced', of('bounced', 'complained'), header], ['Not Sent', of('failed', 'cancelled', 'queued', 'sending'), header], ['Unconfirmed', of('unknown'), header], ['Held', of('held'), header]];
}
export const saveReport = (app: MailApp, name: string, rows: Row[], tracked: boolean) => book(sheets(app, name, rows, tracked), `${app.id}_Mail_Report_${today()}.xlsx`);

export function saveChecks(app: MailApp, rows: Checked[], unused: string[]) {
  const header = ['Row', app.identifier, 'Student Name', 'Email', 'PDF', 'Result', 'Reason', 'Suggested Email'];
  const line = (r: Checked): Record_ => ({ Row: r.row, [app.identifier]: r.enrollmentNo, 'Student Name': r.name, Email: r.email, PDF: r.document, Result: CHECKS[r.status].label, Reason: r.error || '', 'Suggested Email': r.suggestion || '' });
  book([['All', rows.map(line), header], ['To Fix', rows.filter(r => r.status !== 'matched').map(line), header], ['PDFs Without Student', unused.map(PDF => ({ PDF })), ['PDF']]], `${app.id}_Validation_${today()}.xlsx`);
}
