// Consultas a webs públicas. Las usan el servidor y, si allí fallan, el navegador.
async function getJSON(url, headers) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`error ${r.status}`);
  return r.json();
}

export const webTools = {
  async get_weather({ city }, headers) {
    const place = (await getJSON(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=es&name=${encodeURIComponent(city)}`, headers)).results?.[0];
    if (!place) return 'Ciudad no encontrada.';
    const w = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=3&timezone=auto`, headers);
    return { lugar: `${place.name}, ${place.country}`, nota: 'weather_code usa códigos WMO', actual: w.current, unidades: w.current_units, dias: w.daily };
  },
  async search_wikipedia({ query }, headers) {
    const d = await getJSON(`https://es.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrlimit=3&prop=extracts&exintro=1&explaintext=1&exlimit=3&gsrsearch=${encodeURIComponent(query)}`, headers);
    const pages = Object.values(d.query?.pages ?? {}).map((p) => ({ titulo: p.title, texto: (p.extract ?? '').slice(0, 1500) }));
    return pages.length ? pages : 'Sin resultados.';
  },
};
