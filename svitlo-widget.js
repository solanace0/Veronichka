// ТребаСвітло? — віджет для iPhone (програма Scriptable). Версія 3.1
// Той самий вигляд, що й у застосунку: чорний фон, перламутрові акценти, м’яке сяйво.
// Показує: світло є / немає, час наступної зміни, смужку доби, відключення дня
// і статус мережі для твоєї черги: екстрені (червоне сяйво), аварійні (жовте, «!»), стабілізаційні (зелене, «✓»).
// Налаштування підставляються автоматично, коли скрипт копіюється зі застосунку.
// Інша черга без редагування: у полі Parameter віджета напиши, наприклад: kr 3.1  (kr, dp, kz, ky, lv, od ...)

const CFG = { origin: "__ORIGIN__", city: "__CITY__", group: "__GROUP__", name: "__NAME__" };
const CITY_NAMES = { kr: "Кривий Ріг", dp: "Дніпро", kz: "Кам’янське", dn: "Дніпропетровщина", ky: "Київ", kv: "Київщина", od: "Одещина", lv: "Львів", pl: "Полтавщина", kh: "Харківщина", zp: "Запоріжжя", ck: "Черкащина", cn: "Чернігівщина", zt: "Житомирщина", rv: "Рівненщина", tp: "Тернопільщина", km: "Хмельниччина", fr: "Прикарпаття", zk: "Закарпаття" };
const TZ = "Europe/Kyiv";

let city = CFG.city, group = CFG.group;
try {
  const prm = String(args.widgetParameter || "").trim().split(/\s+/);
  if (prm.length === 2 && /^[a-z]{2}$/.test(prm[0]) && /^\d{1,2}\.[1-9]$/.test(prm[1])) { city = prm[0]; group = prm[1]; }
} catch (e) {}
const cityName = CITY_NAMES[city] || CFG.name || city;

// ---------- палітра застосунку ----------
const PEARL = new Color("#F4F1EA"), SOFT = new Color("#D6D2DC"), MUTED = new Color("#9C98A8");
const SEG_ON = new Color("#EFEBE4"), SEG_OFF = new Color("#26252B");
const CHIP = new Color("#FFFFFF", 0.08), CHIP_ON = new Color("#FFFFFF", 0.15);
const TONE = { e: "#FF4D6A", w: "#FFC24B", g: "#3FD79A", n: "#EFEBE4" };

// ---------- час за Києвом (без залежності від Intl) ----------
function kyivNow() {
  const u = new Date(), y = u.getUTCFullYear();
  const lastSun = (m) => { const d = new Date(Date.UTC(y, m + 1, 0)); return d.getUTCDate() - d.getUTCDay(); };
  const dstStart = Date.UTC(y, 2, lastSun(2), 1), dstEnd = Date.UTC(y, 9, lastSun(9), 1);
  const off = u.getTime() >= dstStart && u.getTime() < dstEnd ? 3 : 2;
  const k = new Date(u.getTime() + off * 3600e3);
  const p2 = (n) => String(n).padStart(2, "0");
  return { date: `${k.getUTCFullYear()}-${p2(k.getUTCMonth() + 1)}-${p2(k.getUTCDate())}`, min: k.getUTCHours() * 60 + k.getUTCMinutes() };
}
const addDay = (d, n) => { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };
const p2 = (n) => String(n).padStart(2, "0");
const hm = (m) => `${p2(Math.floor(m / 60) % 24)}:${p2(m % 60)}`;
const hmE = (m) => (m >= 1440 ? "24:00" : hm(m));
const dh = (m) => { const h = Math.floor(m / 60), mm = m % 60; return h ? (mm ? `${h} год ${mm} хв` : `${h} год`) : `${mm} хв`; };
function periods(slots, base) {
  base = base || 0; const o = [];
  slots.forEach((v, i) => {
    const on = !!v, a = base + i * 30;
    if (o.length && o[o.length - 1].on === on) o[o.length - 1].to = a + 30; else o.push({ from: a, to: a + 30, on });
  });
  return o;
}
const okDay = (d) => !!(d && d.slots && d.slots.length === 48 && !(d.slots.every((v) => v === 1) && !d.confirmed));

// ---------- дані (з кешем на випадок без мережі) ----------
async function getJSON(url, cacheName) {
  const fm = FileManager.local();
  const path = fm.joinPath(fm.documentsDirectory(), cacheName);
  try {
    const req = new Request(url); req.timeoutInterval = 12;
    const j = await req.loadJSON();
    if (!j || j.ok === false) throw new Error((j && j.error) || "no data");
    try { fm.writeString(path, JSON.stringify({ j, at: Date.now() })); } catch (e) {}
    return { j, stale: false };
  } catch (e) {
    try { if (fm.fileExists(path)) { const c = JSON.parse(fm.readString(path)); return { j: c.j, stale: true, at: c.at }; } } catch (e2) {}
    return { j: null, stale: true, err: String((e && e.message) || e) };
  }
}
async function loadAll() {
  const t = Date.now();
  const [s, o] = await Promise.all([
    getJSON(`${CFG.origin}/api/schedule?group=${group}&city=${city}&t=${t}`, `svitlo-${city}-${group}.json`),
    getJSON(`${CFG.origin}/api/outages?t=${Math.floor(t / 60000)}`, "svitlo-outages.json")
  ]);
  return { s, o };
}

// ---------- статус мережі для черги (як у застосунку) ----------
function netStatus(o, sched, k) {
  const cs = o && o.cities && o.cities[city];
  const fresh = o && o.fetchedAt && Date.now() - o.fetchedAt < 3 * 3600e3;
  let kind = null, text = "", sub = "";
  if (cs && fresh && !cs.soon) {
    const q = cs.queues || [], mine = !!cs.allQueues || !q.length || q.indexOf(group) >= 0;
    kind = cs.kind || (cs.level === "emergency" ? "emergency" : cs.level === "announced" ? "announced" : cs.level === "unknown" ? "unknown" : cs.stabilizing ? "stabilizing" : "none");
    if (sched && sched.emergency && (kind === "none" || kind === "stabilizing" || kind === "unknown")) kind = "emergency";
    if (kind === "emergency" || kind === "accident" || kind === "announced") {
      if (!mine) return { t: "w", text: "Екстрені в інших чергах", sub: "Діють для черг " + q.join(", ") };
      if (kind === "emergency") return { t: "e", text: "Екстрені відключення", sub: "Графіки не діють" };
      if (kind === "accident") return { t: "w", text: "Аварійні відключення", sub: "Графік може не виконуватись" };
      return { t: "w", text: "Оголошено екстрені", sub: "Ще не підтверджено" };
    }
    if (kind === "unknown") return { t: "n", text: "Статус уточнюється", sub: "" };
    const day = sched && sched.days && sched.days[k.date];
    const offs = okDay(day) ? periods(day.slots).filter((p) => !p.on) : null;
    if (kind === "stabilizing" || (offs && offs.length)) return { t: "g", text: "Стабілізаційні відключення", sub: offs ? (offs.length ? `Сьогодні: ${offs.length}` : "Сьогодні без відключень") : "За графіком" };
    return { t: "n", text: "Екстрених не заявлено", sub: "" };
  }
  if (sched && sched.emergency) return { t: "e", text: "Екстрені відключення", sub: "Графіки не діють" };
  return null;
}

// ---------- фон: чорний із перламутровим сяйвом + колір статусу ----------
function glow(ctx, x, y, r, hex, a) {
  const N = 28;
  for (let i = 0; i < N; i++) {
    const k = i / N, rr = r * (1 - k);
    ctx.setFillColor(new Color(hex, (a / N) * (0.5 + k * 1.1)));
    ctx.fillEllipse(new Rect(x - rr, y - rr, rr * 2, rr * 2));
  }
}
function softStroke(ctx, drawFn, hex, a) { // «розмитий» знак: кілька прозорих обводок різної товщини
  [26, 20, 14, 8].forEach((w, i) => { ctx.setStrokeColor(new Color(hex, a * (0.25 + i * 0.22))); ctx.setLineWidth(w); drawFn(); });
}
function backdrop(w, h, tone) {
  const ctx = new DrawContext();
  ctx.size = new Size(w, h); ctx.opaque = true; ctx.respectScreenScale = false;
  ctx.setFillColor(new Color("#07070A")); ctx.fillRect(new Rect(0, 0, w, h));
  const m = Math.max(w, h);
  glow(ctx, w * 0.5, h * -0.12, m * 0.6, "#EFEBE4", 0.16);
  glow(ctx, w * 1.05, h * 1.1, m * 0.4, "#FFFFFF", 0.05);
  if (tone) {
    const hex = TONE[tone.t];
    glow(ctx, w * 0.86, h * 0.34, m * (tone.t === "n" ? 0.3 : 0.5), hex, tone.t === "n" ? 0.06 : 0.4);
    glow(ctx, w * 0.02, h * 1.08, m * 0.34, hex, tone.t === "n" ? 0 : 0.16);
    const cx = w * 0.86, cy = h * 0.4, s = Math.min(w, h) * 0.3;
    if (tone.t === "g") { // галочка
      softStroke(ctx, () => { const p = new Path(); p.move(new Point(cx - s * 0.5, cy + s * 0.02)); p.addLine(new Point(cx - s * 0.12, cy + s * 0.4)); p.addLine(new Point(cx + s * 0.55, cy - s * 0.42)); ctx.addPath(p); ctx.strokePath(); }, hex, 0.5);
    }
    if (tone.t === "w") { // знак оклику
      softStroke(ctx, () => { const p = new Path(); p.move(new Point(cx, cy - s * 0.5)); p.addLine(new Point(cx, cy + s * 0.12)); ctx.addPath(p); ctx.strokePath(); const d = new Path(); d.move(new Point(cx, cy + s * 0.46)); d.addLine(new Point(cx, cy + s * 0.47)); ctx.addPath(d); ctx.strokePath(); }, hex, 0.5);
    }
  }
  return ctx.getImage();
}

// ---------- смужка доби ----------
function bar(slots, nowMin, w, h, ticks) {
  const th = ticks ? 14 : 0, pad = 5;
  const ctx = new DrawContext();
  ctx.size = new Size(w, h + pad * 2 + th); ctx.opaque = false; ctx.respectScreenScale = true;
  const px = w / 1440, r = Math.min(4, h / 2);
  let path = new Path(); path.addRoundedRect(new Rect(0, pad, w, h), r, r); ctx.addPath(path); ctx.setFillColor(SEG_OFF); ctx.fillPath();
  periods(slots).filter((p) => p.on).forEach((p) => {
    path = new Path(); path.addRoundedRect(new Rect(p.from * px + 0.6, pad, Math.max(2, (p.to - p.from) * px - 1.2), h), r, r);
    ctx.addPath(path); ctx.setFillColor(SEG_ON); ctx.fillPath();
  });
  const nx = Math.min(w - 2, Math.max(2, nowMin * px));
  ctx.setFillColor(new Color("#000000", 0.75)); ctx.fillRect(new Rect(nx - 2.6, 1, 5.2, h + pad * 2 - 2));
  ctx.setFillColor(Color.white()); ctx.fillRect(new Rect(nx - 1.3, 2, 2.6, h + pad * 2 - 4));
  if (ticks) {
    ctx.setTextColor(MUTED); ctx.setFont(Font.mediumSystemFont(9.5));
    [0, 6, 12, 18, 24].forEach((t) => {
      const bw = 26, tx = t * 60 * px, x0 = t === 0 ? 0 : t === 24 ? w - bw : tx - bw / 2;
      ctx.setTextAlignedCenter(); ctx.drawTextInRect(String(t), new Rect(x0, h + pad * 2 + 1, bw, 12));
    });
  }
  return ctx.getImage();
}
function text(stack, s, size, color, weight) {
  const t = stack.addText(String(s));
  t.textColor = color;
  t.font = weight === "r" ? Font.semiboldRoundedSystemFont(size) : weight ? Font.semiboldSystemFont(size) : Font.mediumSystemFont(size);
  t.minimumScaleFactor = 0.6; t.lineLimit = 1;
  return t;
}
function nextChange(j, k) {
  const today = j.days[k.date], tom = j.days[addDay(k.date, 1)];
  let tl = periods(today.slots);
  if (okDay(tom)) {
    const t2 = periods(tom.slots, 1440);
    if (tl[tl.length - 1].on === t2[0].on) { tl[tl.length - 1].to = t2[0].to; t2.shift(); }
    tl = tl.concat(t2);
  }
  const cur = tl.find((p) => k.min >= p.from && k.min < p.to) || tl[0];
  return { cur, known: cur.to < 1440 || (okDay(tom) && cur.to < 2880), left: cur.to - k.min, after: tl.find((p) => p.from === cur.to) };
}
function message(w, fam, title, body, tone) {
  w.backgroundImage = backdrop(640, 300, tone || null);
  w.setPadding(16, 18, 14, 18);
  text(w, "ТребаСвітло?", 12, SOFT, true);
  w.addSpacer();
  text(w, title, fam === "small" ? 16 : 20, PEARL, "r");
  if (body) { w.addSpacer(4); const t = w.addText(body); t.font = Font.mediumSystemFont(12); t.textColor = MUTED; t.minimumScaleFactor = 0.7; t.lineLimit = 3; }
  w.addSpacer();
  return w;
}

async function build() {
  const w = new ListWidget();
  const fam = config.widgetFamily || "medium";
  w.url = CFG.origin;
  w.refreshAfterDate = new Date(Date.now() + 10 * 60 * 1000);
  const { s, o } = await loadAll();
  const j = s.j, k = kyivNow();
  const day = j && j.days && j.days[k.date], known = okDay(day);
  const tone = netStatus(o.j, j, k);

  if (fam.indexOf("accessory") === 0) {
    w.setPadding(0, 0, 0, 0);
    if (tone && tone.t === "e") { text(w, "🚨 Екстрені відключення", 12, Color.white(), true); return w; }
    if (!known) { text(w, j ? "Графік уточнюється" : "Немає даних", 12, Color.white(), true); return w; }
    const n = nextChange(j, k), on = n.cur.on;
    const nt = n.known ? `${on ? "Вимкнення" : "Ввімкнення"} о ${hm(n.cur.to % 1440)}` : "Змін поки немає";
    if (fam === "accessoryInline") { text(w, `${on ? "💡" : "🌙"} ${nt}`, 12, Color.white(), true); return w; }
    if (fam === "accessoryCircular") { w.addSpacer(); text(w, on ? "💡" : "🌙", 16, Color.white(), true); text(w, n.known ? hm(n.cur.to % 1440) : "—", 11, Color.white(), true); w.addSpacer(); return w; }
    text(w, on ? "💡 Світло є" : "🌙 Світла немає", 15, Color.white(), "r");
    text(w, nt, 12, Color.white(), false);
    if (n.known) text(w, `через ${dh(n.left)}`, 11, Color.lightGray(), false);
    return w;
  }

  const small = fam === "small", large = fam === "large";
  if (!j) return message(w, fam, "Немає даних", "Відкрий застосунок і перевір з’єднання. " + (s.err || ""), tone);
  if (!known) {
    const emg = tone && tone.t === "e";
    return message(w, fam, emg ? "🚨 Екстрені відключення" : "Графік уточнюється", emg ? "Планові графіки зараз не діють" : "Відкрий застосунок або сайт оператора", tone);
  }

  const dim = small ? [320, 320] : large ? [640, 680] : [640, 300];
  w.backgroundImage = backdrop(dim[0], dim[1], tone);
  w.setPadding(small ? 14 : 16, small ? 14 : 18, small ? 12 : 14, small ? 14 : 18);

  const head = w.addStack(); head.centerAlignContent();
  text(head, "ТребаСвітло?", small ? 11 : 12, SOFT, true);
  head.addSpacer();
  text(head, `${small ? "" : cityName + " · "}черга ${group}`, small ? 11 : 12, MUTED, false);

  const slots = day.slots, n = nextChange(j, k), on = n.cur.on;
  const offs = periods(slots).filter((p) => !p.on);

  w.addSpacer(small ? 6 : 8);
  text(w, on ? "💡 Світло є" : "🌙 Світла немає", small ? 23 : large ? 32 : 30, PEARL, "r");
  w.addSpacer(2);
  if (n.known) {
    text(w, `${on ? "Вимкнення" : "Ввімкнення"} о ${hm(n.cur.to % 1440)}`, small ? 14 : 16, PEARL, true);
    text(w, `через ${dh(n.left)}` + (!small && n.after ? ` · потім ${on ? "без світла" : "світло"} ${dh(Math.min(n.after.to, 2880) - n.after.from)}` : ""), small ? 12 : 13.5, SOFT, false);
  } else {
    text(w, on ? "Більше відключень немає" : "Світло буде після 24:00", small ? 13 : 15, SOFT, false);
  }
  if (tone && tone.t !== "n") {
    w.addSpacer(small ? 4 : 5);
    const row = w.addStack(); row.centerAlignContent();
    text(row, (tone.t === "e" ? "● " : tone.t === "w" ? "● " : "● ") + tone.text, small ? 11 : 12.5, new Color(TONE[tone.t]), true);
  }

  w.addSpacer(small ? 6 : 8);
  const bw = small ? 140 : 296, bh = small ? 9 : 11;
  const img = w.addImage(bar(slots, k.min, bw, bh, !small));
  img.imageSize = new Size(bw, bh + 10 + (small ? 0 : 14)); img.resizable = true;

  if (!small) {
    const maxRows = large ? 6 : 2;
    w.addSpacer(large ? 8 : 4);
    if (!offs.length) text(w, "Сьогодні без відключень 🎉", 13, SOFT, false);
    else {
      const shown = offs.slice(0, maxRows), row = large ? null : w.addStack();
      shown.forEach((p) => {
        const past = p.to <= k.min, nowOff = k.min >= p.from && k.min < p.to;
        const host = large ? w.addStack() : row;
        if (large) { host.centerAlignContent(); host.setPadding(5, 10, 5, 10); host.cornerRadius = 10; host.backgroundColor = nowOff ? CHIP_ON : CHIP; } else host.spacing = 6;
        text(host, `${hm(p.from)}–${hmE(p.to)}`, 13.5, past ? MUTED : PEARL, true);
        if (large) { host.addSpacer(); text(host, dh(p.to - p.from), 12, nowOff ? PEARL : MUTED, false); w.addSpacer(4); }
        else { text(host, dh(p.to - p.from), 11.5, MUTED, false); host.addSpacer(4); }
      });
      if (offs.length > shown.length) text(w, `+ ще ${offs.length - shown.length}`, 11, MUTED, false);
    }
    if (large) { w.addSpacer(); const onM = slots.filter(Boolean).length * 30; text(w, `Зі світлом ${dh(onM)} · без світла ${dh(1440 - onM)}`, 12, SOFT, false); }
  }
  w.addSpacer(small ? 4 : 6);
  if (s.stale) text(w, "офлайн: показано збережене", 10, MUTED, false);
  else if (j.updated) text(w, `оновлено ${j.updated}`, 10, MUTED, false);
  return w;
}

let widget;
try { widget = await build(); }
catch (e) { // навіть при помилці віджет показує причину, а не порожній екран
  widget = new ListWidget(); widget.backgroundColor = new Color("#07070A");
  const t = widget.addText("ТребаСвітло?\nПомилка: " + String((e && e.message) || e)); t.textColor = Color.white(); t.font = Font.mediumSystemFont(12);
}
if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
