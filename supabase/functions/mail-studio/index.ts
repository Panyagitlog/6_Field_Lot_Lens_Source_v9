// Mail Studio server: status, address checks, test message and the paced sender.
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { createClient } from 'npm:@supabase/supabase-js@2.57.0';
import sanitizeHtml from 'npm:sanitize-html@2.19.0';
import { pump, type Letter } from '../_shared/mail-engine.ts';
import { MARKETING_HTML_POLICY } from '../_shared/marketing-html-policy.ts';
import { signUnsubscribeToken } from '../_shared/marketing-unsubscribe.ts';
import { render } from '../_shared/mail-template.ts';
import { Denied, cors, errorReply, reply } from '../_shared/lotlens.ts';

const BUCKETS: Record<string, string> = { enrollment: 'enrollment-private', jain_certificate: 'jain-certificates-private', stipend_payslip: 'stipend-payslips-private' };
const env = (name: string) => Deno.env.get(name)?.trim() || '';
const same = (a: string, b: string) => { const h = (v: string) => createHash('sha256').update(v).digest('hex'); return !!b && h(a) === h(b); };
const options = { auth: { persistSession: false, autoRefreshToken: false } };

async function post(body: unknown, key: string) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', signal: AbortSignal.timeout(30000), body: JSON.stringify(body),
    headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
  });
  return { status: r.status, body: await r.json().catch(() => ({})), retryAfter: Number(r.headers.get('retry-after')) || undefined };
}
const from = () => env('SENDER_NAME') ? `${env('SENDER_NAME')} <${env('SENDER_EMAIL')}>` : env('SENDER_EMAIL');

/** 'ok', 'dead' (cannot receive mail) or 'unknown' (the lookup failed; not proof of a bad address). */
async function domain(name: string): Promise<string> {
  const ask = async (type: string) => { const r = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`, { signal: AbortSignal.timeout(6000) }); if (!r.ok) throw new Error('dns'); return r.json(); };
  try {
    const mx = await ask('MX');
    if (mx.Status === 3) return 'dead';
    if (mx.Status !== 0) return 'unknown';
    const hosts = (mx.Answer || []).filter((a: { type: number }) => a.type === 15).map((a: { data: string }) => a.data.split(/\s+/)[1]);
    if (hosts.length) return hosts.every((h: string) => h === '.' || !h) ? 'dead' : 'ok';
    const a = await ask('A');
    return a.Status === 0 ? ((a.Answer || []).some((x: { type: number }) => x.type === 1) ? 'ok' : 'dead') : 'unknown';
  } catch { return 'unknown'; }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });
  try {
    const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), options);
    const body = await req.json().catch(() => ({}));
    const scheduled = same(req.headers.get('x-mail-studio-secret') || '', env('MAIL_STUDIO_CRON_SECRET'));
    let apps: string[] = [], email = '';
    if (!scheduled) {
      const authorization = req.headers.get('authorization') || '';
      const { data, error } = await db.auth.getUser(authorization.replace(/^Bearer\s+/i, ''));
      if (error || !data.user) throw new Denied(401, 'Sign in again.');
      const asUser = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { ...options, global: { headers: { Authorization: authorization } } });
      const mine = await asUser.rpc('mail_studio_my_apps');
      apps = mine.data || []; email = data.user.email || '';
      if (mine.error || !apps.length) throw new Denied(403, 'Your staff account is not authorized for Mail Studio.');
    } else if (body.action !== 'pump') throw new Denied(400, 'Unknown operation.');
    const absent = ['RESEND_API_KEY', 'SENDER_EMAIL'].filter((n) => !env(n));
    const broadcastMissing = [
      ...['MAIL_STUDIO_UNSUBSCRIBE_SECRET', 'SENDER_POSTAL_ADDRESS'].filter((n) => !env(n)),
      ...(env('MAIL_STUDIO_UNSUBSCRIBE_SECRET').length > 0 && env('MAIL_STUDIO_UNSUBSCRIBE_SECRET').length < 32 ? ['MAIL_STUDIO_UNSUBSCRIBE_SECRET (minimum 32 characters)'] : []),
    ];

    if (body.action === 'status') {
      const { data } = await db.from('mail_studio_worker').select('last_pump_at,last_event_at').eq('id', 1).single();
      const { error: broadcastSchemaError } = await db.from('mail_studio_broadcast_operators').select('user_id').limit(1);
      const broadcastsReady = !broadcastSchemaError;
      return reply(200, {
        missing: absent,
        broadcastMissing: [...(!broadcastsReady ? ['Broadcasts database migration'] : []), ...broadcastMissing],
        broadcastsReady,
        broadcastsAuthorized: broadcastsReady && apps.includes('broadcasts'),
        webhook: !!env('RESEND_WEBHOOK_SECRET'),
        schedule: !!env('MAIL_STUDIO_CRON_SECRET'),
        lastEvent: data?.last_event_at || null,
        sender: from(),
        postalAddress: env('SENDER_POSTAL_ADDRESS'),
      });
    }
    if (body.action === 'domains') {
      const names = Array.isArray(body.domains) ? [...new Set(body.domains.filter((d: unknown): d is string => typeof d === 'string' && /^[a-z0-9.-]{3,253}$/.test(d)))].slice(0, 100) as string[] : [];
      const result: Record<string, string> = {};
      let next = 0;
      await Promise.all(Array.from({ length: 10 }, async () => { while (next < names.length) { const n = names[next++]; result[n] = await domain(n); } }));
      return reply(200, { domains: result });
    }
    if (absent.length) throw new Denied(503, `The mail server is missing ${absent.join(' and ')}.`);
    if (body.action === 'test') {
      // Tests go only to the signed-in person, so this cannot be used to mail others.
      if (typeof body.subject !== 'string' || typeof body.body !== 'string' || body.subject.length > 300 || body.body.length > 20000) throw new Denied(400, 'Invalid message.');
      const message = render(`[Test] ${body.subject}`, body.body, body.fields && typeof body.fields === 'object' ? Object.fromEntries(Object.entries(body.fields).map(([k, v]) => [k, String(v)])) : {});
      const r = await post({ from: from(), to: [email], ...message }, `mail-studio-test-${crypto.randomUUID()}`);
      if (r.status >= 300) throw new Denied(502, `Test not sent: ${(r.body as { message?: string }).message || r.status}`);
      return reply(200, { to: email });
    }
    if (body.action === 'pump') {
      const holder = crypto.randomUUID();
      const call = async (name: string, args: Record<string, unknown> = {}) => { const { data, error } = await db.rpc(name, args); if (error) throw error; return data; };
      if (!await call('mail_studio_lock', { p_holder: holder, p_seconds: 120 })) return reply(200, { busy: true });
      try {
        const done = await pump({
          from: from(), postalAddress: env('SENDER_POSTAL_ADDRESS'), post, now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
          sanitizeMarketingHtml: (html) => sanitizeHtml(html, MARKETING_HTML_POLICY),
          claim: async (limit) => {
            await call('mail_studio_broadcast_cancel_suppressed');
            return call('mail_studio_claim', { p_limit: limit }) as Promise<Letter[]>;
          },
          halt: (reason) => call('mail_studio_halt', { p_reason: reason }),
          haltCampaign: (letter, reason) => call('mail_studio_halt_campaign', { p_recipient: letter.id, p_reason: reason }),
          canSendMarketing: (letter) => call('mail_studio_broadcast_can_send', { p_recipient: letter.id }),
          unsubscribeUrl: async (letter) => {
            const secret = env('MAIL_STUDIO_UNSUBSCRIBE_SECRET');
            if (!secret) throw new Error('Broadcast unsubscribe is not configured.');
            const url = new URL('/functions/v1/mail-studio-unsubscribe', env('SUPABASE_URL'));
            url.searchParams.set('token', await signUnsubscribeToken(secret, letter.id));
            return url.toString();
          },
          finish: (l, r) => call('mail_studio_finish', { p_id: l.id, p_round: l.round, p_outcome: r.outcome, p_provider: 'provider' in r ? r.provider : null, p_detail: 'detail' in r ? r.detail || null : null, p_wait: 'wait' in r ? Math.ceil(r.wait) : 0, p_ambiguous: 'ambiguous' in r && !!r.ambiguous }),
          pdf: async (l) => {
            const { data, error } = await db.storage.from(BUCKETS[l.app_type]).download(l.document_path);
            if (error) { if (/not.?found/i.test(error.message)) return null; throw error; }
            const file = Buffer.from(await data.arrayBuffer());
            return { base64: file.toString('base64'), sha256: createHash('sha256').update(file).digest('hex') };
          },
        }, { rate: Math.min(10, Math.max(1, Number(env('MAIL_STUDIO_RATE')) || 6)) });
        return reply(200, { ...done, remaining: await call('mail_studio_settle') });
      } finally { await db.rpc('mail_studio_unlock', { p_holder: holder }); }
    }
    throw new Denied(400, 'Unknown operation.');
  } catch (e) { if (!(e instanceof Denied)) console.error('mail-studio', e instanceof Error ? e.message : (e as { message?: string })?.message); return errorReply(e); }
});
