import { createClient } from 'npm:@supabase/supabase-js@2.57.0';
import { verifyUnsubscribeToken } from '../_shared/marketing-unsubscribe.ts';

const html = (body: string, status = 200) => new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Marketing email preferences</title><body style="font:16px system-ui;max-width:560px;margin:12vh auto;padding:24px;color:#1c2530">${body}</body></html>`, {
  status,
  headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
});
const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

Deno.serve(async (req) => {
  if (req.method !== 'GET' && req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const secret = Deno.env.get('MAIL_STUDIO_UNSUBSCRIBE_SECRET')?.trim() || '';
  if (!secret) return new Response('Unsubscribe is not configured', { status: 503 });
  const url = new URL(req.url), token = url.searchParams.get('token') || '';
  const recipient = await verifyUnsubscribeToken(secret, token);
  if (recipient === null) return html('<h1>Invalid unsubscribe link</h1><p>This link is invalid or has expired.</p>', 400);

  if (req.method === 'GET') {
    const action = new URL(url);
    action.search = '';
    action.searchParams.set('token', token);
    return html(`<h1>Unsubscribe from marketing emails</h1><p>Confirm that you no longer want to receive marketing emails.</p><form method="post" action="${escape(action.toString())}"><button style="padding:10px 16px">Unsubscribe</button></form>`);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim();
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
  if (!supabaseUrl || !serviceKey) return new Response('Unsubscribe service is not configured', { status: 503 });
  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.rpc('mail_studio_broadcast_unsubscribe', { p_recipient: recipient });
  if (error) {
    console.error('mail-studio-unsubscribe', error.message);
    return new Response('Unsubscribe could not be saved. Please try again.', { status: 500 });
  }
  if (!data) return html('<h1>Campaign not found</h1><p>This unsubscribe link is not for a Broadcasts campaign.</p>', 404);
  return html('<h1>You are unsubscribed</h1><p>This address will not receive future Broadcasts marketing emails.</p>');
});
