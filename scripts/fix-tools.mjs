// Turns every item in the Tools category into a tool (kind "tool", one per item) so it shows on the Tools page.
// Usage: node scripts/fix-tools.mjs [--dry]   Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
const dry = process.argv.includes("--dry");
const base = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
if (!base || !key) { console.error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY."); process.exit(1); }
const H = { apikey: key, "Content-Type": "application/json", ...(key.startsWith("eyJ") ? { Authorization: "Bearer " + key } : {}) };
async function call(path, opts = {}) {
  const r = await fetch(base + "/rest/v1/" + path, { ...opts, headers: { ...H, ...(opts.headers || {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error((opts.method || "GET") + " " + path.slice(0, 60) + " -> HTTP " + r.status + " " + t.slice(0, 300));
  return t ? JSON.parse(t) : null;
}
const rows = await call("items?select=id,data");
const bad = rows.filter(r => r.data && r.data.cat === "Tools" && r.data.kind !== "tool");
console.log("Items in Tools category that are not tools yet:", bad.length);
for (const r of bad) console.log("-", r.data.name, "at", r.data.loc, "(qty was " + r.data.qty + ")");
if (dry) { console.log("Dry run: nothing written."); process.exit(0); }
for (const r of bad) {
  const d = r.data;
  const data = { ...d, kind: "tool", qty: 1, unit: "ea", min: 0, par: 1, nfc: !!d.nfc, tracker: d.tracker || "", out: d.out || null };
  await call("items?id=eq." + encodeURIComponent(r.id), { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ data, updated_at: new Date().toISOString() }) });
}
console.log("Fixed", bad.length);
