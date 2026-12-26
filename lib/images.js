// Crea imágenes con Cloudflare Workers AI (modelo FLUX.1 schnell).
export async function createImage(prompt, account, token) {
  if (!account || !token) {
    return { error: 'La creación de imágenes no está activada: faltan CLOUDFLARE_ACCOUNT_ID y CLOUDFLARE_API_TOKEN en Vercel.' };
  }
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ prompt: String(prompt).slice(0, 2000), steps: 4 }),
      signal: AbortSignal.timeout(25_000),
    },
  );
  const text = await res.text();
  if (res.ok) {
    const data = JSON.parse(text).result?.image;
    return data ? { data, mime: 'image/jpeg' } : { error: 'No ha salido ninguna imagen.' };
  }
  console.error('imagen', res.status, text.slice(0, 400));
  if (res.status === 429) return { error: 'Se ha acabado el cupo gratis de imágenes de hoy.' };
  if (res.status === 401 || res.status === 403) return { error: 'El token de Cloudflare no es válido o no tiene permiso de Workers AI.' };
  if (/nsfw|flagged/i.test(text)) return { error: 'El filtro de seguridad ha rechazado esa imagen.' };
  return { error: `El generador de imágenes ha fallado (error ${res.status}).` };
}
