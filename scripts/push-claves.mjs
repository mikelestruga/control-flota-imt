// Crea UNA vez las claves de las notificaciones push (VAPID) y las guarda en Supabase (tabla push_cfg).
// No imprime la clave privada. Si ya existen, no hace nada.
import crypto from "node:crypto";
const URL_ = (process.env.SUPABASE_URL || "https://diogbjjhkxtlbpvvvzla.supabase.co") + "/rest/v1/push_cfg";
const KEY = process.env.SUPABASE_SERVICE_KEY || "";
if (!KEY) { console.error("ERROR: falta el secreto SUPABASE_SERVICE_KEY"); process.exit(1); }
const h = { apikey: KEY, "Content-Type": "application/json" }; if (KEY.startsWith("eyJ")) h.Authorization = "Bearer " + KEY;
const b64u = b => Buffer.from(b).toString("base64url");
const r0 = await fetch(URL_ + "?select=k", { headers: h });
if (!r0.ok) { console.error("ERROR: Supabase respondió", r0.status, await r0.text(), "(¿ejecutaste supabase/notificaciones.sql?)"); process.exit(1); }
const ex = (await r0.json()).map(x => x.k);
if (ex.includes("public") && ex.includes("private")) { console.log("Las claves ya existen. No se cambió nada."); process.exit(0); }
const e = crypto.createECDH("prime256v1"); e.generateKeys();
const rows = [{ k: "public", v: b64u(e.getPublicKey()) }, { k: "private", v: b64u(e.getPrivateKey()) }];
const r = await fetch(URL_, { method: "POST", headers: { ...h, Prefer: "resolution=merge-duplicates" }, body: JSON.stringify(rows) });
if (!r.ok) { console.error("ERROR al guardar:", r.status, await r.text()); process.exit(1); }
console.log("Claves creadas y guardadas en Supabase ✔ (la clave privada no se muestra).");
