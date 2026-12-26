// Busca en internet con Tavily (1 crédito por búsqueda básica).
export async function searchWeb({ query, news }, key) {
  if (!key) return { error: 'La búsqueda en internet no está activada: falta TAVILY_API_KEY en Vercel.' };
  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      query: String(query ?? '').slice(0, 380),
      search_depth: 'basic',
      max_results: 5,
      topic: news === true ? 'news' : 'general',
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    console.error('búsqueda', res.status, (await res.text()).slice(0, 300));
    if (res.status === 401) return { error: 'La clave de Tavily no es válida.' };
    if (res.status === 429) return { error: 'Demasiadas búsquedas seguidas. Hay que esperar un minuto.' };
    if (res.status === 432 || res.status === 433) return { error: 'Se han acabado las búsquedas gratis de este mes.' };
    return { error: `La búsqueda ha fallado (error ${res.status}).` };
  }
  const results = ((await res.json()).results ?? []).map((r) => ({
    titulo: String(r.title ?? '').slice(0, 150),
    url: r.url,
    ...(r.published_date ? { fecha: r.published_date } : {}),
    texto: String(r.content ?? '').slice(0, 900),
  }));
  return results.length ? { results } : { error: 'Sin resultados.' };
}
