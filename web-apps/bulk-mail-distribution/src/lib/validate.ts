import { emailIssue, matchStudents, type DocumentRecord, type MatchStatus, type Student } from './bulk-engine';
import type { MailApp } from './apps';
import { missing, type Fields } from '../../../../supabase/functions/_shared/mail-template';

export type Check = MatchStatus | 'name_mismatch' | 'already_sent' | 'bounced_before' | 'dead_domain' | 'missing_field';
export interface Checked extends Student { row: number; document: string; sha256?: string; status: Check; error?: string; suggestion?: string; values: Fields }
export interface Context { suppressed?: Map<string, string>; dead?: Set<string>; already?: Map<string, string | null>; accepted?: Set<string>; template?: string }

export const CHECKS: Record<Check, { label: string; tone: string; accept?: string }> = {
  matched: { label: 'Ready', tone: 'good' },
  invalid_email: { label: 'Wrong email', tone: 'bad' },
  suspected_dummy: { label: 'Doubtful email', tone: 'warn', accept: 'Address is right' },
  dead_domain: { label: 'Domain has no mail', tone: 'bad' },
  bounced_before: { label: 'Bounced before', tone: 'bad' },
  duplicate: { label: 'Duplicate', tone: 'warn' },
  missing_pdf: { label: 'No PDF', tone: 'bad' },
  ambiguous_pdf: { label: 'PDF problem', tone: 'bad' },
  name_mismatch: { label: 'Name differs', tone: 'warn', accept: 'Same student' },
  already_sent: { label: 'Already sent', tone: 'warn', accept: 'Send again' },
  missing_field: { label: 'Missing detail', tone: 'warn' },
};
export const acceptKey = (row: number, check: Check) => `${row}:${check}`;

// Words that describe the document rather than the student.
const GENERIC = /^(enroll?ment|letter|offer|jain|university|certificate|certi|degree|diploma|stipend|payslip|pay|slip|salary|final|signed|copy|new|pdf|scan|scanned|student|bvoc|bba|bcom|mba|bca|mr|mrs|ms|kumar|kumari|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)$/;
const words = (v: string) => v.normalize('NFKD').toLowerCase().split(/[^\p{L}\p{M}]+/u).filter(w => w.length > 2 && !GENERIC.test(w));
/** The name in the filename, when it shares no word with the student's name. */
export function differentName(fileName: string, id: string, name: string): string | undefined {
  const rest = fileName.replace(/\.pdf$/i, '').slice(id.length), inFile = words(rest), expected = words(name);
  if (!inFile.length || !expected.length) return;
  const joined = expected.join(''), file = inFile.join('');
  return inFile.some(w => joined.includes(w)) || expected.some(w => file.includes(w)) ? undefined : rest.replace(/[_\s-]+/g, ' ').trim();
}

export function check(students: Student[], documents: DocumentRecord[], app: MailApp, context: Context = {}): Checked[] {
  const accepted = (row: number, c: Check) => !!context.accepted?.has(acceptKey(row, c));
  return matchStudents(students, documents, app.id).map((m, i) => {
    const row = i + 1, email = m.email.toLowerCase(), issue = emailIssue(m.email);
    const values: Fields = { ...m.fields, 'Student Name': m.name, [app.identifier]: m.enrollmentNo, Email: m.email };
    const done = (status: Check, error?: string): Checked => ({ ...m, row, status, error, suggestion: issue?.suggestion, values });
    if (m.status !== 'matched' && !(m.status === 'suspected_dummy' && m.error === issue?.error && accepted(row, 'suspected_dummy'))) return done(m.status, m.error);
    const bounced = context.suppressed?.get(email);
    if (bounced) return done('bounced_before', bounced);
    const domain = email.split('@')[1];
    if (context.dead?.has(domain)) return done('dead_domain', `${domain} cannot receive email`);
    const other = app.id === 'stipend_payslip' || accepted(row, 'name_mismatch') ? undefined : differentName(m.document, m.enrollmentNo, m.name);
    if (other) return done('name_mismatch', `The PDF is named "${other}"`);
    if (context.already?.has(m.enrollmentNo) && !accepted(row, 'already_sent')) {
      const when = context.already.get(m.enrollmentNo);
      return done('already_sent', `Sent in an earlier campaign${when ? ` on ${new Date(when).toLocaleDateString()}` : ''}`);
    }
    const absent = context.template ? missing(context.template, values) : [];
    return absent.length ? done('missing_field', `The message needs: ${absent.join(', ')}`) : done('matched');
  });
}
