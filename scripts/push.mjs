// Envía notificaciones push a los choferes con los vencimientos de SUS vehículos favoritos.
// Se ejecuta todos los días desde GitHub Actions. PRUEBA=1 envía una notificación de prueba a todos los activos.
import fs from "node:fs";
import { calcular } from "./avisos.mjs";

const SB = process.env.SUPABASE_URL || "https://diogbjjhkxtlbpvvvzla.supabase.co";
const KEY = process.env.SUPABASE_SERVICE_KEY || "";
const PRUEBA = process.env.PRUEBA === "true" || process.env.PRUEBA === "1";
const DRY = process.env.DRY_RUN === "1";
const hoy = process.env.HOY || new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());
const H = () => { const h = { apikey: KEY, "Content-Type": "application/json" }; if (KEY.startsWith("eyJ")) h.Authorization = "Bearer " + KEY; return h; };

async function leer(path) {
  const out = []; let from = 0;
  for (;;) {
    const r = await fetch(`${SB}/rest/v1/${path}`, { headers: { ...H(), Range: `${from}-${from + 499}` } });
    if (!r.ok) throw new Error(`Supabase respondió ${r.status}: ${await r.text()}`);
    const rows = await r.json(); out.push(...rows); if (rows.length < 500) break; from += 500;
  }
  return out;
}
const coll = async c => (await leer(`docs?coll=eq.${c}&select=id,data&order=id`)).map(x => ({ id: x.id, ...x.data }));

// Para no molestar todos los días: por vencer a 30, 15, 7, 3, 1 y 0 días; vencidos al día siguiente y luego cada 7 días.
const toca = d => [30, 15, 7, 3, 1, 0, -1].includes(d) || (d < -1 && (-d) % 7 === 0);
const fd = f => { const [a, b, c] = f.split("-"); return `${c}/${b}/${a}`; };
const txt = x => `${x.pat} · ${x.doc.replace(/ \(solo 1ª cuota.*\)/, "")}: ` + (x.d < 0 ? `vencido hace ${-x.d} d` : x.d === 0 ? "vence hoy" : `vence ${fd(x.fecha)} (faltan ${x.d} d)`);

export function armar(items, plates) {
  const mine = items.filter(x => plates.includes(x.id) && toca(x.d)).sort((a, b) => a.d - b.d);
  if (!mine.length) return null;
  const venc = mine.filter(x => x.d < 0).length;
  const body = mine.slice(0, 3).map(txt).join("\n") + (mine.length > 3 ? `\ny ${mine.length - 3} más` : "");
  return { title: venc ? `⚠ ${venc} documento(s) vencido(s)` : "Documentos por vencer", body, url: "./", tag: "venc-" + hoy };
}

// Mantención por km (misma regla que la app: plan propio o estándar del tipo/plan, desde el último «Cambio de aceite»)
const PLAN_DEF = { "Camionetas": 10000, "Minibuses": 10000 };
export function maintKm(v, logs, plans) {
  const pl = v.mplan ? plans.find(x => x.id === v.mplan) : null;
  const own = +((v.maint || {}).every) || 0, e = own || (pl && +pl.km) || PLAN_DEF[v.tipo] || 0;
  if (!e) return null;
  const ms = logs.filter(l => l.plate === v.id && l.type === "mant" && +l.km && (l.tipos || []).includes("Cambio de aceite")).map(l => +l.km), lk = +((v.maint || {}).lastKm) || 0;
  if (!own && !ms.length && !lk) return null;
  const next = (ms.length ? Math.max(...ms) : lk) + e;
  return { next, rem: next - (+v.km || 0) };
}
// Mantención por horas (igual que la app: plan propio o estándar del tipo/plan, desde el último «Cambio de aceite» con horas)
const PLAN_DEF_H = { "Grúas": 500, "Movimiento de tierra": 250 };
export function maintHrs(v, logs, plans) {
  const pl = v.mplan ? plans.find(x => x.id === v.mplan) : null, m = v.maintH || {};
  const own = +m.every || 0, e = own || (pl && +pl.h) || PLAN_DEF_H[v.tipo] || 0;
  if (!e) return null;
  const hs = logs.filter(l => l.plate === v.id && l.type === "mant" && +l.hrs && (l.tipos || []).includes("Cambio de aceite")).map(l => +l.hrs), lh = +m.lastH || 0;
  if (!own && !hs.length && !lh) return null;
  const next = (hs.length ? Math.max(...hs) : lh) + e;
  return { next, rem: next - (+v.hrs || 0) };
}
export const NIVELES_H = [25, 50, 100];
// Plan de mantención global (colección mplans): cada ítem con su propio «primero» y «cada» (igual que itemSt de la app)
const normN = x => String(x || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
export function planItems(v, logs, plans) {
  const pl = v.mplan ? plans.find(x => x.id === v.mplan) : null; if (!pl || !(pl.items || []).length) return null;
  const out = [];
  for (const it of pl.items) {
    const u = it.unit === "h" ? "h" : "km", cur = u === "h" ? (+v.hrs || 0) : (+v.km || 0), n = normN(it.name);
    let last = null;
    for (const l of logs) { if (l.plate !== v.id || l.type !== "mant") continue; if (![...(l.tipos || []), ...(l.mayor || [])].map(normN).includes(n)) continue; const x = u === "h" ? +l.hrs || 0 : +l.km || 0; if (x > 0 && (!last || x > last)) last = x; }
    const d = (v.mdone || {})[it.id]; if (d && +d.val > 0 && (!last || +d.val >= last)) last = +d.val;
    const ev = +it.every || 0, fi = +it.first || 0, w = +it.warn || (u === "h" ? 50 : 1000);
    const next = last ? (ev ? last + ev : (fi && last < fi - w ? fi : null)) : (fi || (ev ? Math.max(ev, Math.ceil((cur + 1) / ev) * ev) : null));
    if (next == null) continue;
    out.push({ key: v.id + "|p|" + it.id, name: it.name, u, next, rem: next - cur });
  }
  return out;
}
// Avisos 2.000, 1.000 y 500 km antes de la mantención (y 100, 50 y 25 h en equipos por horas). Cada nivel se avisa una sola vez por ciclo (estado en chofer.nm).
export const NIVELES = [500, 1000, 2000];
export function armarMant(vehs, logs, plans, plates, nm = {}) {
  const lines = [], nuevo = { ...nm }, n1 = x => Number(x).toLocaleString("es-CL");
  for (const id of plates) {
    const v = vehs.find(x => x.id === id); if (!v || v.sold) continue;
    const pat = v.sinPatente ? "S/P" : id.replace(/^([A-Z]{4})(\d{2})$/, "$1-$2").replace(/^([A-Z]{2})(\d{4})$/, "$1-$2").replace(/^([A-Z]{3})(\d{3})$/, "$1-$2");
    const pi = planItems(v, logs, plans);
    const cand = pi ? pi.map(x => ["" + x.u, x.key, x, x.u === "h" ? NIVELES_H : NIVELES]) : [["km", id, maintKm(v, logs, plans), NIVELES], ["h", id + "|h", maintHrs(v, logs, plans), NIVELES_H]];
    for (const [u, key, info, niv] of cand) {
      if (!info) continue;
      const lvl = niv.find(n => info.rem <= n); if (!lvl) { delete nuevo[key]; continue; }
      const st = nm[key]; if (st && st.next === info.next && st.lvl <= lvl) continue;
      lines.push(`${pat}${info.name ? " · " + info.name : ""}: ` + (info.rem < 0 ? `atrasada ${n1(-info.rem)} ${u}` : info.rem === 0 ? "toca ahora" : `faltan ${n1(info.rem)} ${u}` + (info.name ? "" : " para la mantención") + ` (a los ${n1(info.next)} ${u})`));
      nuevo[key] = { next: info.next, lvl };
    }
  }
  if (!lines.length) return null;
  return { msg: { title: "🔧 Mantención próxima", body: lines.slice(0, 3).join("\n") + (lines.length > 3 ? `\ny ${lines.length - 3} más` : ""), url: "./", tag: "mant-" + hoy }, nm: nuevo };
}

async function main() {
  if (!KEY) throw new Error("Falta el secreto SUPABASE_SERVICE_KEY");
  const cfg = Object.fromEntries((await leer("push_cfg?select=k,v")).map(x => [x.k, x.v]));
  if (!cfg.public || !cfg.private) throw new Error("Faltan las claves: ejecuta primero el workflow «Notificaciones: crear claves»");
  const webpush = (await import("web-push")).default;
  webpush.setVapidDetails("https://flota.imtspa.cl", cfg.public, cfg.private);
  const vehs = await coll("vehicles"), choferes = (await coll("chofer")).filter(c => c.on && c.sub && c.sub.endpoint);
  const logsM = await leer("docs?coll=eq.logs&data-%3E%3Etype=eq.mant&select=id,data&order=id").then(r => r.map(x => ({ id: x.id, ...x.data }))), plans = await coll("mplans");
  const items = calcular(vehs, hoy, false, []);
  const todos = [...items.venc, ...items.por];
  console.log(`Fecha (Chile): ${hoy} · choferes con notificaciones: ${choferes.length}`);
  let env = 0, bad = 0;
  for (const c of choferes) {
    const lista = [];
    if (PRUEBA) lista.push({ msg: { title: "Control de Flota", body: "Notificación de prueba ✔ Ya recibes avisos en este teléfono.", url: "./", tag: "prueba" } });
    else {
      const d = armar(todos, c.plates || []); if (d) lista.push({ msg: d });
      const m = armarMant(vehs, logsM, plans, c.plates || [], c.nm || {}); if (m) lista.push(m);
    }
    for (const it of lista) {
    const msg = it.msg;
    console.log(`→ ${c.name || c.id}: ${msg.title}`);
    if (DRY) continue;
    try { await webpush.sendNotification(c.sub, JSON.stringify(msg)); env++;
      if (it.nm) { c.nm = it.nm; await fetch(`${SB}/rest/v1/docs?coll=eq.chofer&id=eq.${encodeURIComponent(c.id)}`, { method: "PATCH", headers: H(), body: JSON.stringify({ data: (({ id, ...r }) => r)(c) }) }); }
    }
    catch (e) {
      bad++; console.log("  no se pudo enviar:", e.statusCode || e.message);
      if (e.statusCode === 404 || e.statusCode === 410) { // el teléfono ya no está suscrito
        await fetch(`${SB}/rest/v1/docs?coll=eq.chofer&id=eq.${encodeURIComponent(c.id)}`, { method: "PATCH", headers: H(), body: JSON.stringify({ data: (({ id, ...r }) => ({ ...r, on: false, sub: null }))(c) }) });
      }
      break;
    }
    }
  }
  console.log(`Enviadas: ${env} · fallidas: ${bad}`);
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error("ERROR:", e.message); process.exit(1); });
