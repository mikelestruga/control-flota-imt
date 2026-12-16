// Libera espacio en Supabase Storage (bucket "archivos") borrando solo lo que ya no se necesita:
//  · originales que ya tienen su copia verificada en R2 (el registro apunta a "r2/<mismo nombre>")
//  · archivos que ningún registro usa (huérfanos, con más de 1 día)
// NUNCA borra un archivo que algún registro todavía usa desde Supabase, ni uno sin copia verificada en R2.
// Por defecto solo informa. Variables: SUPABASE_SERVICE_KEY · BORRAR=1 para borrar de verdad
import { SB_URL, sbHeaders } from "./onedrive.mjs";
const BORRAR = process.env.BORRAR === "1", BUCKET = "archivos", DIA = 864e5;
const R2_PUB = "https://pub-525fdfed407d40389dcfb14e4be404a7.r2.dev";

async function filas() {
  const out = []; let from = 0;
  for (;;) {
    const r = await fetch(`${SB_URL}/rest/v1/docs?select=coll,id,data&order=coll,id`, { headers: { ...sbHeaders(), Range: `${from}-${from + 499}` } });
    if (!r.ok) throw new Error(`Supabase respondió ${r.status}: ${await r.text()}`);
    const rows = await r.json(); out.push(...rows); if (rows.length < 500) break; from += 500;
  }
  return out;
}
async function objetos() {
  const out = []; let offset = 0;
  for (;;) {
    const r = await fetch(`${SB_URL}/storage/v1/object/list/${BUCKET}`, { method: "POST", headers: { ...sbHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ prefix: "", limit: 1000, offset, sortBy: { column: "name", order: "asc" } }) });
    if (!r.ok) throw new Error(`No se pudo listar el bucket (${r.status}): ${await r.text()}`);
    const l = await r.json(); out.push(...l.filter(o => o.id)); if (l.length < 1000) break; offset += 1000;
  }
  return out;
}
const mb = b => (b / 1048576).toFixed(1) + " MB";
const size = o => +o.metadata?.size || 0;
// ¿Cómo aparece el archivo en los registros? "r2" (solo como r2/<nombre>), "sb" (directo desde Supabase) o "ninguno"
function uso(blob, name) {
  let i = -1, r2 = false;
  while ((i = blob.indexOf(name, i + 1)) >= 0) { if (blob.slice(Math.max(0, i - 3), i) === "r2/") r2 = true; else return "sb"; }
  return r2 ? "r2" : "ninguno";
}
async function enR2(o) {
  try {
    const r = await fetch(`${R2_PUB}/r2/${o.name.split("/").map(encodeURIComponent).join("/")}`, { method: "HEAD" });
    return r.ok && +r.headers.get("content-length") === size(o);
  } catch { return false; }
}

async function main() {
  const rows = await filas(), blob = rows.map(r => JSON.stringify(r.data)).join("\n");
  const objs = await objetos(), ahora = Date.now();
  console.log(`Bucket "${BUCKET}": ${objs.length} archivos · ${mb(objs.reduce((a, o) => a + size(o), 0))}`);
  const borrar = [], sb = [], sinCopia = [], nuevos = [];
  for (const o of objs) {
    if (ahora - new Date(o.created_at).getTime() <= DIA) { nuevos.push(o); continue; }
    const u = uso(blob, o.name);
    if (u === "sb") sb.push(o);
    else if (u === "ninguno") borrar.push({ o, why: "sin uso" });
    else if (await enR2(o)) borrar.push({ o, why: "copia en R2 verificada" });
    else sinCopia.push(o);
  }
  const tot = l => mb(l.reduce((a, x) => a + size(x.o || x), 0));
  console.log(`Se pueden borrar: ${borrar.length} archivos · ${tot(borrar)}  (con copia verificada en R2: ${borrar.filter(b => b.why !== "sin uso").length}, sin uso: ${borrar.filter(b => b.why === "sin uso").length})`);
  console.log(`Se conservan: ${sb.length} que algún registro usa desde Supabase · ${nuevos.length} subidos hace menos de 1 día · ${sinCopia.length} sin copia verificada en R2`);
  sinCopia.slice(0, 10).forEach(o => console.log(`  · SIN COPIA EN R2: ${o.name}`));
  sb.slice(0, 10).forEach(o => console.log(`  · en uso desde Supabase: ${o.name}`));
  if (!BORRAR) { console.log("No se borró nada. Ejecuta de nuevo con «Borrar» marcado para liberar el espacio."); return; }
  let n = 0, b = 0;
  for (let i = 0; i < borrar.length; i += 50) {
    const lote = borrar.slice(i, i + 50);
    const r = await fetch(`${SB_URL}/storage/v1/object/${BUCKET}`, { method: "DELETE", headers: { ...sbHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: lote.map(x => x.o.name) }) });
    if (!r.ok) console.log(`  · no se pudo borrar un lote (${r.status})`); else { n += lote.length; b += lote.reduce((a, x) => a + size(x.o), 0); }
  }
  console.log(`Borrados: ${n} archivos · ${mb(b)} liberados`);
}
main().catch(e => { console.error("ERROR:", e.message); process.exit(1); });
