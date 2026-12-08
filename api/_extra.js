// Додаткові джерела статусу «екстрені/аварійні відключення». Усі працюють «м’яко»: якщо джерело не відповіло,
// воно просто показується в картці як «не відповіло», а решта джерел продовжують працювати.
//  1. Сайт ДТЕК напряму (+ запасний шлях через відкритий reader-проксі, якщо сайт відповідає захистом від ботів).
//  2. Сайт Укренерго (ua.energy): офіційні заяви про введення екстрених/аварійних відключень.
//  3. Агрегатор новин Google News (RSS): заголовки великих українських медіа (УНІАН, Суспільне, Укрінформ, Інтерфакс тощо).
//     Це лише рівень «оголошено»: новина без підтвердження оператора ніколи не стає червоним статусом.
import { isStart, isCancel, citiesOf, queuesOf } from './_telegram.js';
import { AREA_CODES } from './_regions.js';

const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', 'accept-language': 'uk-UA,uk;q=0.9,en;q=0.5', accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' };
const NATION = /(?:у|в|по)\s+(?:усіх|всіх)\s+(?:област|регіон)|по\s+всій\s+(?:Україні|території\s+України)|(?:усіх|всіх)\s+областях\s+України/i;
const EXCEPT = /крім|окрім|за\s+винятком/i;
const DTEK_ZONES = ['kr', 'dp', 'kz', 'dn', 'ky', 'kv', 'od'];
const DTEK_PAGES = [
  ['https://www.dtek-dnem.com.ua/ua/shutdowns', ['kr', 'dp', 'kz', 'dn']],
  ['https://www.dtek-kem.com.ua/ua/shutdowns', ['ky']],
  ['https://www.dtek-krem.com.ua/ua/shutdowns', ['kv']],
  ['https://www.dtek-oem.com.ua/ua/shutdowns', ['od']]
];
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const decode = (s) => String(s || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/\s+/g, ' ').trim();

async function getText(url, ms = 7000, headers = UA) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(ms), redirect: 'follow' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.text();
}
// Сторінка могла віддати заглушку захисту від ботів замість вмісту
const blocked = (t) => t.length < 1500 && /incapsula|imperva|captcha|access denied|just a moment|cf-chl|enable javascript/i.test(t) || /_Incapsula_Resource|cf-browser-verification/i.test(t.slice(0, 4000));

// Розбір тексту сторінки на оголошення: речення з дієсловом введення + «екстрені/аварійні відключення»
function sentencesToItems(text, source, { zones, official, ts = null, link = null }) {
  const out = [], seen = new Set();
  for (const raw of text.split(/(?<=[.!?])\s+/)) {
    const t = raw.trim();
    if (t.length < 25 || t.length > 320 || /\?/.test(t) || seen.has(t)) continue;
    const st = isStart(t), ca = isCancel(t);
    if (!st && !ca) continue;
    let cities = citiesOf(t, '');
    if (NATION.test(t) && !EXCEPT.test(t)) cities = [...AREA_CODES];
    if (zones && !cities.length) cities = zones.slice(); // сторінка конкретного оператора: заява стосується його зон
    if (zones) cities = cities.filter((c) => zones.includes(c));
    if (!cities.length) continue;
    seen.add(t);
    out.push({ text: clip(t, 300), cities, cancelled: ca && !st, ...queuesOf(t), source, official: !!official, ts, link });
    if (out.length >= 6) break;
  }
  return out;
}

// ---------- 1. Сайт ДТЕК напряму ----------
async function fetchDtekPage(url) {
  let html = null, via = 'напряму', lastErr = null;
  try { html = await getText(url, 7000); if (blocked(html)) { lastErr = new Error('захист від ботів'); html = null; } } catch (e) { lastErr = e; }
  if (!html) { // запасний шлях: відкритий reader-проксі віддає текст сторінки
    try { html = await getText('https://r.jina.ai/' + url, 12000, { 'user-agent': UA['user-agent'], accept: 'text/plain', 'x-return-format': 'text' }); via = 'через проксі'; if (blocked(html)) throw new Error('захист від ботів'); }
    catch (e) { throw lastErr || e; }
  }
  // Прапорець із вбудованих даних сторінки, якщо він є
  const m = /["']emergency["']\s*:\s*\{[^}]{0,200}?["']enabled["']\s*:\s*(true|false)/i.exec(html);
  return { html, via, flag: m ? m[1] === 'true' : null };
}
export async function fetchDtekDirect() {
  const res = await Promise.allSettled(DTEK_PAGES.map(([u]) => fetchDtekPage(u)));
  const items = [], zonesOk = {};
  res.forEach((r, i) => {
    const [url, zones] = DTEK_PAGES[i];
    if (r.status !== 'fulfilled') { zones.forEach((z) => { zonesOk[z] = zonesOk[z] || false; }); return; }
    zones.forEach((z) => { zonesOk[z] = true; });
    const { html, via, flag } = r.value;
    const text = decode(html);
    const src = 'Сайт ДТЕК (' + via + ')';
    if (flag === true) items.push({ text: 'На сайті ДТЕК увімкнено прапорець екстрених відключень.', cities: zones.slice(), cancelled: false, queues: [], allQueues: true, source: src, official: true, ts: Date.now(), link: url });
    else items.push(...sentencesToItems(text, src, { zones, official: true, ts: Date.now(), link: url }));
  });
  return { ok: Object.values(zonesOk).some(Boolean), zonesOk, items };
}

// ---------- 2. Сайт Укренерго ----------
export async function fetchUkrenergoSite() {
  let text = '';
  const urls = ['https://ua.energy/', 'https://ua.energy/zagalna-informacziya/'];
  let lastErr = null;
  for (const u of urls) {
    try { const h = await getText(u, 7000); if (blocked(h)) throw new Error('захист від ботів'); text += ' ' + decode(h); if (text.length > 2000) break; } catch (e) { lastErr = e; }
  }
  if (text.length < 500) throw lastErr || new Error('порожня відповідь');
  return { ok: true, items: sentencesToItems(text, 'Укренерго (сайт)', { official: true, ts: Date.now(), link: 'https://ua.energy/' }) };
}

// ---------- 3. Новини великих медіа (Google News RSS) ----------
const NEWS_Q = ['екстрені відключення світла', 'аварійні відключення світла', 'графіки відключень не діють'];
export function parseRss(xml) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const b = m[1], g = (tag) => { const x = new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>', 'i').exec(b); return x ? decode(x[1]) : ''; };
    const ts = Date.parse(g('pubDate'));
    if (isNaN(ts)) continue;
    let title = g('title'), outlet = g('source');
    if (outlet && title.endsWith(' - ' + outlet)) title = title.slice(0, -(outlet.length + 3));
    out.push({ title, outlet: outlet || 'новини', link: g('link'), ts });
  }
  return out;
}
export async function fetchNews() {
  const rs = await Promise.allSettled(NEWS_Q.map((q) => getText('https://news.google.com/rss/search?q=' + encodeURIComponent(q + ' when:1d') + '&hl=uk&gl=UA&ceid=UA:uk', 7000)));
  if (!rs.some((r) => r.status === 'fulfilled')) throw new Error('Google News недоступний');
  const now = Date.now(), seen = new Set(), items = [];
  for (const r of rs) {
    if (r.status !== 'fulfilled') continue;
    for (const n of parseRss(r.value)) {
      if (now - n.ts > 8 * 36e5 || n.ts > now + 5 * 6e4 || seen.has(n.title)) continue;
      seen.add(n.title);
      const t = n.title;
      const st = isStart(t), ca = isCancel(t);
      if (!st && !ca) continue;
      let cities = citiesOf(t, '');
      if (NATION.test(t) && !EXCEPT.test(t)) cities = [...AREA_CODES];
      if (!cities.length) continue;
      items.push({ text: clip(t, 260), cities, cancelled: ca && !st, ...queuesOf(t), source: 'Новини: ' + n.outlet, official: false, news: true, ts: n.ts, link: n.link });
    }
  }
  return { ok: true, items: items.sort((a, b) => b.ts - a.ts).slice(0, 20) };
}

export async function fetchExtra() {
  const [d, u, n] = await Promise.allSettled([fetchDtekDirect(), fetchUkrenergoSite(), fetchNews()]);
  return {
    dtek: d.status === 'fulfilled' ? d.value : { ok: false, zonesOk: {}, items: [], error: String(d.reason && d.reason.message || d.reason) },
    ue: u.status === 'fulfilled' ? u.value : { ok: false, items: [], error: String(u.reason && u.reason.message || u.reason) },
    news: n.status === 'fulfilled' ? n.value : { ok: false, items: [], error: String(n.reason && n.reason.message || n.reason) }
  };
}
// Стан додаткових джерел для зони (для рядка «перевірені джерела» в картці)
export function extraChecked(city, X) {
  if (!X) return [];
  const out = [];
  if (DTEK_ZONES.includes(city)) out.push({ name: 'Сайт ДТЕК (напряму)', ok: !!(X.dtek.zonesOk && X.dtek.zonesOk[city]), ts: X.dtek.ok ? Date.now() : null });
  out.push({ name: 'Укренерго (сайт)', ok: !!X.ue.ok, ts: X.ue.ok ? Date.now() : null });
  out.push({ name: 'Новини великих медіа', ok: !!X.news.ok, ts: X.news.ok ? Date.now() : null });
  return out;
}
