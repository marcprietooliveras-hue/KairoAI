// Comprueba que el token de Google/Firebase es auténtico, sin librerías.
const KEYS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let cache = { keys: [], until: 0 };

async function findKey(kid) {
  if (Date.now() > cache.until || !cache.keys.some((k) => k.kid === kid)) {
    const res = await fetch(KEYS_URL, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`claves de Google: ${res.status}`);
    cache = { keys: (await res.json()).keys, until: Date.now() + 3600_000 };
  }
  return cache.keys.find((k) => k.kid === kid);
}

const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString());

// Devuelve los datos del usuario, o null si el token no vale.
export async function verifyToken(token, projectId) {
  const [head, body, signature, extra] = String(token).split('.');
  if (!head || !body || !signature || extra !== undefined) return null;
  let header, user;
  try { header = decode(head); user = decode(body); } catch { return null; }
  if (header?.alg !== 'RS256' || !header.kid) return null;

  const jwk = await findKey(header.kid);
  if (!jwk) return null;
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('jwk', jwk, algorithm, false, ['verify']);
  const authentic = await crypto.subtle.verify(algorithm, key,
    Buffer.from(signature, 'base64url'), new TextEncoder().encode(`${head}.${body}`));

  const now = Date.now() / 1000;
  const ok = authentic && user.aud === projectId && user.iss === `https://securetoken.google.com/${projectId}` &&
    user.exp > now && user.iat <= now + 60 && user.sub && user.email_verified === true &&
    user.firebase?.sign_in_provider === 'google.com';
  return ok ? user : null;
}
