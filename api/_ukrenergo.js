// Статус енергосистеми по областях зі застосунку «Укренерго» (неофіційне відкрите дзеркало lasercat12/ua-power-status).
// Це ДРУГЕ, незалежне від сайту ДТЕК джерело для розділу «Аварії».
// Важливо: статус стосується ВСІЄЇ області, а не міста чи черги. Тому він лише попереджає («оголошено»),
// ніколи не вмикає червоний статус «діють» для конкретного міста, і ніколи не каже «екстрених немає»:
// локальна аварія в мережі оператора в цьому джерелі не видна.
const URLS = [
  'https://raw.githubusercontent.com/lasercat12/ua-power-status/main/data/regions.json'
];
const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36', accept: 'application/json' };
const STALE_MS = 2 * 36e5; // за описом джерела: generated_at старший за 2 години — дані неактуальні

// код «зони» застосунку → як область названа в Укренерго
const NAME_RE = {
  kr: /Дніпропетровськ|Dnipropetrovsk/i, dp: /Дніпропетровськ|Dnipropetrovsk/i, kz: /Дніпропетровськ|Dnipropetrovsk/i, dn: /Дніпропетровськ|Dnipropetrovsk/i,
  ky: /^\s*м\.?\s*Київ\s*$|^\s*Kyiv\s*(city)?\s*$/i,
  kv: /Київськ[аа]\s*обл|Kyiv\s*Oblast/i,
  od: /Одеськ|Odesa|Odessa/i, lv: /Львівськ|Lviv/i, pl: /Полтавськ|Poltava/i, kh: /Харківськ|Kharkiv/i,
  zp: /Запорізьк|Zaporizh/i, ck: /Черкаськ|Cherkas/i, cn: /Чернігівськ|Chernih/i, zt: /Житомирськ|Zhytomyr/i,
  rv: /Рівненськ|Rivne/i, tp: /Тернопільськ|Ternopil/i, km: /Хмельницьк|Khmelnyts/i, fr: /Івано-Франківськ|Ivano-Frankivsk/i,
  zk: /Закарпатськ|Zakarpat/i
};

const ts = (v) => { const t = Date.parse(v); return isNaN(t) ? null : t; };

// Розбір regions.json → { generatedTs, regions:[{name,slug,status,title,sinceTs,periodEndTs}] }
export function parseRegions(j) {
  const arr = j && Array.isArray(j.regions) ? j.regions : null;
  if (!arr) return null;
  const regions = arr.filter((r) => r && typeof r === 'object').map((r) => ({
    name: String(r.name_uk || r.name_en || r.slug || ''),
    nameEn: String(r.name_en || ''),
    slug: String(r.slug || ''),
    status: String(r.status || 'unknown'),
    title: String(r.title_uk || r.title_en || ''),
    sinceTs: ts(r.since),
    periodEndTs: r.period && typeof r.period === 'object' ? ts(r.period.end) : null
  }));
  return { generatedTs: ts(j.generated_at) || ts(j.changed_at), regions };
}

// Статус для зони: { known, stale, emergency, status, title, ts, region }
export function ukrenergoFor(parsed, city, now = Date.now()) {
  const re = NAME_RE[city];
  if (!parsed || !re) return { known: false };
  const rg = parsed.regions.find((r) => re.test(r.name) || re.test(r.nameEn) || re.test(r.slug));
  if (!rg) return { known: false };
  const stale = !parsed.generatedTs || now - parsed.generatedTs > STALE_MS;
  // «Діє» лише якщо період обмежень ще не закінчився (або кінець не вказано)
  const live = !rg.periodEndTs || rg.periodEndTs > now - 5 * 6e4;
  return { known: true, stale, emergency: rg.status === 'emergency_outages' && live, status: rg.status, title: rg.title, ts: parsed.generatedTs, since: rg.sinceTs, region: rg.name };
}

export async function fetchUkrenergo() {
  let lastErr = null;
  for (const u of URLS) {
    try {
      const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(7000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const p = parseRegions(await r.json());
      if (!p || !p.regions.length) throw new Error('порожня відповідь');
      return p;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Укренерго: джерело недоступне');
}
