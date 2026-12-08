// Статус екстрених відключень для Кривого Рогу, Дніпра й Кам’янського (ДТЕК Дніпровські електромережі).
//
// Джерела за надійністю:
//  1. Прапорець emergency на сайті ДТЕК (через відкрите дзеркало) — дані самого оператора, окремо по містах/районах.   → «Діють екстрені» (підтверджено)
//  2. YASNO API, статус черги EmergencyShutdowns — лише для міста Дніпро.                                                → «Діють екстрені» (підтверджено)
//  3. Оголошення оператора: сторінка YASNO та Telegram ДТЕК/Укренерго (суворий розбір, лише з дієсловом введення).      → «Оголошено» (ще не підтверджено)
//  4. Telegram ОВА та Ради оборони Кривого Рогу — лише стрічка повідомлень «як є», без автоматичних висновків.
// Адресних даних (вулиця, причина, час відновлення) відкриті джерела не дають, тому нічого не вигадуємо.
import { fetchTelegram, isStart, isCancel, queuesOf, channelsFor } from './_telegram.js';
import { fetchFlags, cityStatus } from './_dtek.js';
import { fetchUkrenergo, ukrenergoFor } from './_ukrenergo.js';
import { fetchExtra, extraChecked } from './_extra.js';

const YASNO = 'https://app.yasno.ua/api/blackout-service/public/shutdowns/regions/3/dsos/301/planned-outages';
// Київ (ДТЕК КЕМ): регіон 25, оператор 902; у YASNO черги Києва мають вигляд 1.1 … 60.1
const YASNO_KY = 'https://app.yasno.ua/api/blackout-service/public/shutdowns/regions/25/dsos/902/planned-outages';
const YASNO_CITIES = ['dp', 'ky']; // зони, для яких статус екстрених береться з YASNO
const ANNOUNCE = 'https://static.yasno.ua/dnipro/outages';
const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36', 'accept-language': 'uk-UA,uk;q=0.9' };
const GROUP_RE = /^\d{1,2}\.[1-9]$/;
import { AREA_CODES, AREAS } from './_regions.js';
const CITIES = AREA_CODES;
const kyivYmd = (s) => { const d = new Date(s); return isNaN(d) ? String(s).slice(0, 10) : new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(d); };

// ---------- Оголошення на сторінці YASNO (м. Дніпро) ----------
export function parseAnnouncements(html) {
  const text = String(html || '')
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const seen = new Set(), out = [];
  for (const raw of text.replace(/(^|\s)(м|смт|с|вул|просп|обл)\.\s+/gi, '$1$2§ ').split(/(?<=[.!?])\s+/)) {
    const t = raw.replace(/§/g, '.').trim();
    if (t.length < 20 || t.length > 260 || /[?]/.test(t) || seen.has(t)) continue;
    if (!/(екстрен|аварійн|графіки не діють|графік не діє)/i.test(t)) continue;
    const cancelled = isCancel(t);
    if (!isStart(t) && !cancelled) continue;
    // Сторінка YASNO стосується міста Дніпро; інше місто — лише якщо названо прямо
    const cities = [];
    if (/Дніпр(?:о|і|а|у|ом|ові)(?![а-яіїєґ])/i.test(t)) cities.push('dp');
    if (/Кам[’'ʼ`]?янськ(?![а-яіїєґ]*\s+район)/i.test(t)) cities.push('kz');
    if (/Крив(ий|ого|ому)\s+Р(іг|огу|озі)/i.test(t)) cities.push('kr');
    if (!cities.length) continue;
    seen.add(t);
    out.push({ text: t, cities, cancelled, ...queuesOf(t), source: 'YASNO', ts: null });
    if (out.length >= 6) break;
  }
  return out;
}
async function fetchAnnouncements() {
  try {
    const r = await fetch(ANNOUNCE, { headers: UA, signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return { ok: true, items: parseAnnouncements(await r.text()) };
  } catch (e) { return { ok: false, items: [] }; }
}

// ---------- YASNO статуси черг (лише Дніпро) ----------
export function stateOf(st) {
  const s = String(st || '');
  if (!s) return 'unknown';
  if (/emergency/i.test(s)) return 'emergency';
  if (/wait|not.?publ|unknown/i.test(s)) return 'waiting';
  return 'normal';
}
export function parse(j) {
  const src = (j && (j.groups || j.data)) || j || {};
  const groups = {};
  let newest = null;
  for (const k of Object.keys(src).filter((x) => GROUP_RE.test(x)).sort()) {
    const g = src[k] || {};
    const day = (d) => (d && typeof d === 'object' ? { date: d.date ? kyivYmd(d.date) : null, status: d.status || null, state: stateOf(d.status) } : null);
    const ts = Date.parse(g.updatedOn || (j && j.updatedOn) || '');
    if (!isNaN(ts) && (newest === null || ts > newest)) newest = ts;
    groups[k] = { today: day(g.today), tomorrow: day(g.tomorrow), updatedOn: isNaN(ts) ? null : ts };
  }
  return { groups, updatedTs: newest };
}
async function fetchYasno(url = YASNO) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('YASNO HTTP ' + r.status);
  const out = parse(await r.json());
  if (!Object.keys(out.groups).length) throw new Error('YASNO: порожня відповідь');
  return out;
}

// ---------- Підсумок по місту ----------
// level: emergency (підтверджено) | announced (оголошено, не підтверджено) | none | unknown
export function buildCity(city, { dtek, yasno, annYasno, tgItems, ue, tgChannels, extra }) {
  const reasons = [];
  let level = 'none', queues = [], allQueues = false;
  const checked = [];

  // 1. Сайт ДТЕК
  if (dtek && dtek.known) {
    checked.push({ name: 'Сайт ДТЕК (дзеркало)', ok: true, ts: dtek.updatedTs || null, stale: !!dtek.stale });
    if (dtek.emergency) {
      level = 'emergency'; allQueues = true;
      reasons.push({ src: 'Сайт ДТЕК', ts: dtek.updatedTs || null, text: dtek.districts ? 'ДТЕК оголосив екстрені відключення: ' + dtek.districts + '.' : 'ДТЕК оголосив екстрені відключення на своєму сайті.' });
    }
  } else checked.push({ name: 'Сайт ДТЕК (дзеркало)', ok: false });

  // 2. YASNO (Дніпро, Київ)
  if (YASNO_CITIES.includes(city)) {
    if (yasno) {
      checked.push({ name: 'YASNO (статус черг)', ok: true, ts: yasno.updatedTs || null });
      const total = Object.keys(yasno.groups).length;
      const em = Object.entries(yasno.groups).filter(([, g]) => g.today && g.today.state === 'emergency').map(([k]) => k);
      if (em.length) {
        level = 'emergency';
        if (em.length === total) allQueues = true; else queues = [...new Set([...queues, ...em])];
        reasons.push({ src: 'YASNO', ts: yasno.updatedTs || null, text: em.length === total ? 'YASNO: екстрені відключення діють для всіх черг.' : 'YASNO: екстрені відключення діють для черг ' + em.join(', ') + '.' });
      }
    } else checked.push({ name: 'YASNO (статус черг)', ok: false });
  }

  // Офіційні Telegram-канали, які ми опитали для цієї зони (показуються як джерела)
  for (const c of channelsFor(city, tgChannels || [])) checked.push(c);
  for (const c of extraChecked(city, extra)) checked.push(c);

  // 3. Оголошення операторів (лише рівень «оголошено»)
  if (level !== 'emergency') {
    // Якщо свіжий знімок сайту ДТЕК каже «немає», то оголошення, старіші за цей знімок, у банер не беремо (вони лишаються в стрічці)
    const freshDtekTs = dtek && dtek.known && !dtek.stale && !dtek.emergency ? dtek.updatedTs || 0 : 0;
    const exItems = extra ? [...extra.dtek.items, ...extra.ue.items, ...extra.news.items] : [];
    const anns = [...tgItems.filter((a) => a.cities.includes(city)), ...annYasno.filter((a) => a.cities.includes(city)), ...exItems.filter((a) => a.cities.includes(city))].sort((a, b) => (b.ts || 0) - (a.ts || 0));
    const active = anns.filter((a) => !a.cancelled && (a.ts == null || a.ts > freshDtekTs - 10 * 6e4));
    if (active.length) {
      // Офіційний канал оператора (ДТЕК, Укренерго) прямо повідомив про введення екстрених відключень, і свіжі дані не кажуть протилежного:
      // показуємо як діючі (червоним). Оголошення зі сторінки YASNO без підтвердження лишаються «оголошено».
      const official = active.some((a) => a.official || /Telegram/.test(a.source || ''));
      const denied = dtek && dtek.known && !dtek.stale && !dtek.emergency;
      level = official && !denied ? 'emergency' : 'announced';
      for (const a of active.slice(0, 3)) {
        reasons.push({ src: a.source, ts: a.ts, link: a.link || null, text: a.text });
        if (a.allQueues || (level === 'emergency' && !(a.queues || []).length)) allQueues = true; else queues = [...new Set([...queues, ...(a.queues || [])])];
      }
    }
  }
  // 4. Укренерго (статус області). Лише попередження: не червоне «діють» і ніколи не «немає екстрених».
  if (ue && ue.known) {
    checked.push({ name: 'Укренерго (статус області)', ok: true, ts: ue.ts || null, stale: !!ue.stale });
    const dtekDenies = dtek && dtek.known && !dtek.stale && !dtek.emergency;
    if (ue.emergency && !ue.stale && level !== 'emergency' && !dtekDenies && level !== 'announced') {
      level = 'announced';
      reasons.push({ src: 'Укренерго', ts: ue.ts || null, text: 'Укренерго, область «' + ue.region + '»: ' + (ue.title || 'діють екстрені відключення') + '. Чи стосується це саме твого міста — перевір на сайті оператора.' });
    }
  } else if (ue) checked.push({ name: 'Укренерго (статус області)', ok: false });
  // «Не заявлено» можна казати лише за свіжими даними ДТЕК (або YASNO для Дніпра); інакше чесно «невідомо»
  const solid = (dtek && dtek.known && !dtek.stale) || (YASNO_CITIES.includes(city) && !!yasno);
  if (level === 'none' && !solid) level = 'unknown';
  const ukrenergo = ue && ue.known ? { region: ue.region, status: ue.status, title: ue.title, emergency: !!ue.emergency, stale: !!ue.stale, ts: ue.ts || null } : null;
  const stabilizing = !!(dtek && dtek.stabilizing);
  return { level, kind: kindOf(level, reasons, stabilizing), queues: queues.sort(), allQueues, reasons, checked, ukrenergo, stabilizing, otherDistricts: (dtek && dtek.otherDistricts) || null, checkedAt: Date.now() };
}

// Тип статусу для картки на головному екрані:
//  emergency   — «Екстрені відключення» (червоний): оператор підтвердив (сайт ДТЕК, YASNO, офіційний канал);
//  accident    — «Аварійні відключення» (жовтий): в оголошенні прямо сказано «аварійн…», без слова «екстрен…»;
//  announced   — оголошено екстрені, але ще не підтверджено (жовтий);
//  stabilizing — діють стабілізаційні (погодинні) відключення за графіком (зелений);
//  none / unknown — без особливих обмежень / даних недостатньо (нейтральний).
export function kindOf(level, reasons, stabilizing) {
  const txt = (reasons || []).map((r) => r && r.text || '').join(' ');
  const onlyAccident = /аварійн|(?:^|[^А-ЯІЇЄҐа-яіїєґ])ГАВ(?:$|[^А-ЯІЇЄҐа-яіїєґ])/.test(txt) && !/екстрен|(?:^|[^А-ЯІЇЄҐа-яіїєґ])ГЕО(?:$|[^А-ЯІЇЄҐа-яіїєґ])/i.test(txt);
  if (level === 'emergency') return onlyAccident ? 'accident' : 'emergency';
  if (level === 'announced') return onlyAccident ? 'accident' : 'announced';
  if (level === 'unknown') return 'unknown';
  return stabilizing ? 'stabilizing' : 'none';
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  try {
    const debug = !!(req.query && req.query.debug);
    const [ys, ann, tg, fl, yk, uk, ex] = await Promise.allSettled([fetchYasno(), fetchAnnouncements(), fetchTelegram(), fetchFlags(), fetchYasno(YASNO_KY), fetchUkrenergo(), fetchExtra()]);
    const X = ex.status === 'fulfilled' ? ex.value : null;
    const UE = uk.status === 'fulfilled' ? uk.value : null;
    const yasno = ys.status === 'fulfilled' ? ys.value : null;
    const yasnoKy = yk.status === 'fulfilled' ? yk.value : null;
    const A = ann.status === 'fulfilled' ? ann.value : { ok: false, items: [] };
    const T = tg.status === 'fulfilled' ? tg.value : { ok: false, items: [], feed: [], channels: [] };
    const F = fl.status === 'fulfilled' ? fl.value : { flags: [], errors: [String(fl.reason && fl.reason.message || fl.reason)] };

    const cities = {};
    for (const c of CITIES) {
      cities[c] = buildCity(c, { dtek: cityStatus(F.flags, c), yasno: c === 'ky' ? yasnoKy : yasno, annYasno: A.items, tgItems: T.items, ue: UE ? ukrenergoFor(UE, c) : { known: false }, tgChannels: T.channels, extra: X });
      cities[c].feed = (T.feed || []).filter((a) => a.cities.includes(c)).slice(0, 8);
      cities[c].operator = AREAS[c].operator;
      if (!AREAS[c].mirror && !AREAS[c].loe) cities[c].soon = true;
    }
    if (!(F.flags.length || yasno || yasnoKy || T.ok || A.ok || UE || (X && (X.dtek.ok || X.ue.ok || X.news.ok)))) throw new Error('жодне джерело не відповіло');
    const groups = yasno ? yasno.groups : {};
    const emergencyGroups = Object.values(groups).filter((g) => g.today && g.today.state === 'emergency').length;
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=30');
    return res.status(200).json({
      ok: true, fetchedAt: Date.now(), cities, groups, emergencyGroups, updatedTs: yasno ? yasno.updatedTs : null,
      yasnoOk: !!yasno, dtekOk: F.flags.length > 0, telegramOk: T.ok, announceOk: A.ok, telegram: T.channels || [],
      ...(debug ? { extra: X ? { dtek: { ok: X.dtek.ok, error: X.dtek.error || null, items: X.dtek.items.length }, ukrenergoSite: { ok: X.ue.ok, error: X.ue.error || null, items: X.ue.items.length }, news: { ok: X.news.ok, error: X.news.error || null, items: X.news.items.length } } : null, dtekFlags: F.flags, dtekErrors: F.errors, ukrenergoOk: !!UE, ukrenergoError: uk.status === 'rejected' ? String(uk.reason && uk.reason.message || uk.reason) : null, yasnoKyError: yk.status === 'rejected' ? String(yk.reason && yk.reason.message || yk.reason) : null, yasnoError: ys.status === 'rejected' ? String(ys.reason && ys.reason.message || ys.reason) : null } : {})
    });
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ ok: false, error: 'Джерела статусів недоступні (' + (e && e.message || 'помилка') + ')' });
  }
}
