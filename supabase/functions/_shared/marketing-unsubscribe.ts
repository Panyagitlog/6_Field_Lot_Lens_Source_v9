const encoder = new TextEncoder();

function base64url(bytes: Uint8Array) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(value: string) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4);
  return Uint8Array.from(atob(normalized), character => character.charCodeAt(0));
}

async function signingKey(secret: string, usage: KeyUsage[]) {
  if (secret.length < 32) throw new Error('The unsubscribe secret must be at least 32 characters.');
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, usage);
}

export async function signUnsubscribeToken(secret: string, recipientId: number) {
  if (!Number.isSafeInteger(recipientId) || recipientId < 1) throw new Error('Invalid recipient id.');
  const key = await signingKey(secret, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(String(recipientId))));
  return `${recipientId}.${base64url(signature)}`;
}

export async function verifyUnsubscribeToken(secret: string, token: string) {
  const match = /^([1-9]\d{0,18})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return null;
  const recipientId = Number(match[1]);
  if (!Number.isSafeInteger(recipientId)) return null;
  try {
    const key = await signingKey(secret, ['verify']);
    return await crypto.subtle.verify('HMAC', key, fromBase64url(match[2]), encoder.encode(match[1])) ? recipientId : null;
  } catch {
    return null;
  }
}
