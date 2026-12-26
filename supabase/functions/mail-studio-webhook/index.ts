// Receives delivered, bounced and spam events. Deploy with --no-verify-jwt: the signature is the check.
import { createClient } from 'npm:@supabase/supabase-js@2.57.0';
import { readEvent, verifySvix } from '../_shared/mail-webhook.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const secret = Deno.env.get('RESEND_WEBHOOK_SECRET')?.trim();
  if (!secret) return new Response('Not configured', { status: 503 });
  const payload = await req.text();
  if (!await verifySvix(secret, req.headers, payload)) return new Response('Invalid signature', { status: 401 });
  const event = readEvent(req.headers.get('svix-id')!, JSON.parse(payload));
  if (!event) return new Response('Ignored');
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await db.rpc('mail_studio_event', event);
  // An error answer makes the provider deliver the event again later.
  if (error) { console.error('mail-studio-webhook', error.message); return new Response('Retry', { status: 500 }); }
  return new Response('OK');
});
