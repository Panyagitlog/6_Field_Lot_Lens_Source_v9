// The message template. The Mail Studio screen and the mail server both use this file,
// so the preview is exactly what students receive.
export type Fields = Record<string, string>;
const key = (v: string) => v.trim().toLowerCase().replace(/\s+/g, ' ');
const PLACE = /\{\{\s*([^{}]+?)\s*\}\}/g;
export const HTML_BODY_PREFIX = '<!--mail-studio-html-v1-->\n';

export const placeholders = (text: string) => [...new Set([...text.matchAll(PLACE)].map((m) => key(m[1])))];
export function fill(text: string, fields: Fields): string {
  const known = new Map(Object.entries(fields).map(([k, v]) => [key(k), v]));
  return text.replace(PLACE, (whole, name) => known.get(key(name)) ?? whole);
}
export const encodeHtmlBody = (html: string) => `${HTML_BODY_PREFIX}${html}`;
export const isHtmlBody = (body: string) => body.startsWith(HTML_BODY_PREFIX);
export const htmlBodySource = (body: string) => isHtmlBody(body) ? body.slice(HTML_BODY_PREFIX.length) : '';

export function htmlToPlainText(html: string) {
  return html
    .replace(/<(script|style|head|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\b[^>]*>|<hr\b[^>]*>/gi, '\n')
    .replace(/<\/(?:p|div|h[1-6]|li|tr|td|th|blockquote|table)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&#(?:x([0-9a-f]+)|(\d+));?/gi, (_match, hex, decimal) => {
      const code = Number.parseInt(hex || decimal, hex ? 16 : 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
/** Placeholders with no value for this student. */
export function missing(text: string, fields: Fields): string[] {
  const known = new Map(Object.entries(fields).map(([k, v]) => [key(k), v]));
  return placeholders(text).filter((name) => !known.get(name)?.trim());
}
/** Only the columns the message uses leave the PC. */
export function used(text: string, fields: Fields): Fields {
  const names = new Set(placeholders(text));
  return Object.fromEntries(Object.entries(fields).filter(([k]) => names.has(key(k))));
}
const escape = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function render(subject: string, body: string, fields: Fields) {
  const htmlMode = isHtmlBody(body);
  const source = (htmlMode ? htmlBodySource(body) : body).replace(/\r\n?/g, '\n').trim();
  const text = fill(htmlMode ? htmlToPlainText(source) : source, fields).trim();
  // Format the template before adding student data, so a name cannot introduce formatting or links.
  const safe: Fields = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, escape(v).replace(/'/g, '&#39;')]));
  const formatted = htmlMode
    ? source
    : escape(source)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/https:\/\/[^\s<{]+[^\s<{.,;:!?)]/g, (url) => `<a href="${url}" style="color:#17692f">${url}</a>`)
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 16px">${p.replace(/\n/g, '<br>')}</p>`)
    .join('');
  return {
    subject: fill(subject, fields).replace(/[\r\n]+/g, ' ').trim(),
    text: htmlMode ? text : text.replace(/\*\*(.+?)\*\*/g, '$1'),
    html: `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.55;color:#1c2530;max-width:600px">${fill(formatted, safe)}</div>`,
  };
}
