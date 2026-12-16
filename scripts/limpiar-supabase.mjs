// Libera espacio en Supabase Storage: borra del bucket "archivos" los archivos que ya NINGÚN registro usa
// (por ejemplo, los originales que quedaron tras migrar a R2). Por defecto solo informa (no borra).
// Variables: SUPABASE_SERVICE_KEY · BORRAR=1 para borrar de verdad
import { SB_URL, sbHeaders } from "./onedrive.mjs";
const BORRAR = process.env.BORRAR === "1", BUCKET = "archivos", DIA = 864e5;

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

async function main() {
  const rows = await filas(), blob = rows.map(r => JSON.stringify(r.data)).join("\n");
  const objs = await objetos();
  const total = objs.reduce((a, o) => a + (+o.metadata?.size || 0), 0);
  console.log(`Bucket "${BUCKET}": ${objs.length} archivos · ${mb(total)}`);
  const ahora = Date.now();
  const huerf = objs.filter(o => !blob.includes(o.name) && ahora - new Date(o.created_at).getTime() > DIA);
  const usados = objs.length - huerf.length, pesoH = huerf.reduce((a, o) => a + (+o.metadata?.size || 0), 0);
  console.log(`En uso por algún registro (o subidos hace menos de 1 día): ${usados}`);
  console.log(`Sin uso (se pueden borrar): ${huerf.length} archivos · ${mb(pesoH)}`);
  huerf.slice(0, 10).forEach(o => console.log(`  · ${o.name} (${mb(+o.metadata?.size || 0)})`));
  if (!BORRAR) { console.log("No se borró nada. Ejecuta de nuevo con «Borrar» marcado para liberar el espacio."); return; }
  let n = 0;
  for (let i = 0; i < huerf.length; i += 50) {
    const lote = huerf.slice(i, i + 50).map(o => o.name);
    const r = await fetch(`${SB_URL}/storage/v1/object/${BUCKET}`, { method: "DELETE", headers: { ...sbHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: lote }) });
    if (!r.ok) console.log(`  · no se pudo borrar un lote (${r.status})`); else n += lote.length;
  }
  console.log(`Borrados: ${n} archivos · ${mb(pesoH)} liberados`);
}
main().catch(e => { console.error("ERROR:", e.message); process.exit(1); });
