// Verifies and reads delivery events (Resend signs them with Svix).
const bytes = (v: string) => Uint8Array.from(atob(v), (c) => c.charCodeAt(0));
export async function verifySvix(secret: string, headers: Headers, payload: string, now = Date.now()): Promise<boolean> {
  const id = headers.get('svix-id'), stamp = headers.get('svix-timestamp'), signatures = headers.get('svix-signature');
  if (!id || !stamp || !signatures || !/^\d+$/.test(stamp) || Math.abs(now / 1000 - Number(stamp)) > 300) return false;
  const key = await crypto.subtle.importKey('raw', bytes(secret.replace(/^whsec_/, '')), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const signed = new TextEncoder().encode(`${id}.${stamp}.${payload}`);
  for (const part of signatures.split(' ')) {
    const [version, value] = part.split(',');
    if (version !== 'v1' || !value) continue;
    try { if (await crypto.subtle.verify('HMAC', key, bytes(value), signed)) return true; } catch { /* Not base64; try the next one. */ }
  }
  return false;
}
/** Null for mail that Mail Studio did not send. */
export function readEvent(id: string, event: any) {
  const raw = event?.data?.tags;
  const tags = Array.isArray(raw) ? Object.fromEntries(raw.map((t: any) => [t.name, t.value])) : raw || {};
  if (!/^\d+$/.test(tags.ms_recipient || '') || !/^\d+$/.test(tags.ms_round || '') || typeof event.type !== 'string') return null;
  const b = event.data.bounce, info = b || event.data.failed || event.data.suppressed || {};
  return {
    p_event: id, p_type: event.type, p_at: event.created_at || new Date().toISOString(),
    p_recipient: Number(tags.ms_recipient), p_round: Number(tags.ms_round), p_provider: event.data.email_id || null,
    p_detail: [b?.subType, info.message || info.reason].filter(Boolean).join(': ') || null,
    p_permanent: b?.type === 'Permanent' || event.type === 'email.suppressed',
  };
}
