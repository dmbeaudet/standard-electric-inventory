// One-time import of the real shop stock (import/real-stock.json) into Supabase.
// Run from GitHub: Actions > "Import real stock" > Run workflow (it backs up first).
// Usage: node scripts/import-stock.mjs <stock.json> [--dry]
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ALSO_DELETE (comma-separated item ids), OVERWRITE ("yes" to replace items already imported)
import { readFile } from "node:fs/promises";

const file = process.argv[2] || "import/real-stock.json";
const dry = process.argv.includes("--dry");
const base = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
if (!base || !key) { console.error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY."); process.exit(1); }
const H = { apikey: key, "Content-Type": "application/json", ...(key.startsWith("eyJ") ? { Authorization: "Bearer " + key } : {}) };
async function call(path, opts = {}) {
  const r = await fetch(base + "/rest/v1/" + path, { ...opts, headers: { ...H, ...(opts.headers || {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error(opts.method + " " + path.slice(0, 60) + " -> HTTP " + r.status + " " + t.slice(0, 300));
  return t ? JSON.parse(t) : null;
}
const { locs, items } = JSON.parse(await readFile(file, "utf8"));
const isSample = id => /^m10\d\d$/.test(id) || /^t0\d\d$/.test(id); // made-up seed items m1001.. and t001..
const isSamplePerson = id => /^p([1-9]|10)$/.test(id); // made-up seed people p1..p10 (real staff have longer ids)
const also = (process.env.ALSO_DELETE || "").split(",").map(s => s.trim()).filter(Boolean);

const live = await call("items?select=id,data", { method: "GET" });
const liveIds = new Set(live.map(r => r.id));
const del = live.filter(r => isSample(r.id) || also.includes(r.id)).map(r => r.id);
const clash = items.filter(i => liveIds.has(i.id) && !isSample(i.id));
if (clash.length && process.env.OVERWRITE !== "yes") {
  console.error(clash.length + " imported items are already in the database (e.g. " + clash[0].id + " " + clash[0].name + "). The import already ran; quantities may have changed since. Re-run with overwrite = yes only to reset them.");
  process.exit(1);
}
const keep = live.filter(r => !del.includes(r.id) && !items.some(i => i.id === r.id));
const firstArea = locs.find(l => !/^(truck|job site)/i.test(l));
const moved = keep.filter(r => r.data && (!locs.includes(r.data.loc) || (r.data.out && isSamplePerson(r.data.out.who))));
const people = await call("people?select=id,data", { method: "GET" });
const delPeople = people.filter(r => isSamplePerson(r.id)).map(r => r.id);

console.log("Live items now:", live.length);
console.log("Delete (sample/test):", del.length);
console.log("Import (new real stock):", items.length, "(" + items.filter(i => i.kind === "tool").length + " tools)");
console.log("Keep (added by staff):", keep.map(r => r.id + " " + (r.data?.name || "")).join("; ") || "none");
if (moved.length) console.log("Fix (old location gone, or checked out to a sample person):", moved.map(r => r.data.name + " from " + r.data.loc).join("; "));
console.log("Delete sample people:", people.filter(r => delPeople.includes(r.id)).map(r => r.data?.name).join(", ") || "none");
console.log("Keep people:", people.filter(r => !delPeople.includes(r.id)).map(r => r.data?.name).join(", "));
console.log("Locations:", locs.join(", "));
if (dry) { console.log("Dry run: nothing written."); process.exit(0); }

for (let i = 0; i < del.length; i += 100) {
  const ids = del.slice(i, i + 100);
  await call("items?id=in.(" + ids.map(encodeURIComponent).join(",") + ")", { method: "DELETE" });
  await call("log?data->>itemId=in.(" + ids.map(encodeURIComponent).join(",") + ")", { method: "DELETE" });
}
for (let i = 0; i < items.length; i += 100) {
  await call("items?on_conflict=id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(items.slice(i, i + 100).map(it => ({ id: it.id, data: it, updated_at: new Date().toISOString() }))) });
}
for (const r of moved) {
  await call("items?id=eq." + encodeURIComponent(r.id), { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ data: { ...r.data, loc: locs.includes(r.data.loc) ? r.data.loc : firstArea, out: r.data.out && isSamplePerson(r.data.out.who) ? null : r.data.out }, updated_at: new Date().toISOString() }) });
}
if (delPeople.length) {
  const ids = delPeople.map(encodeURIComponent).join(",");
  await call("log?data->>who=in.(" + ids + ")", { method: "DELETE" });
  await call("people?id=in.(" + ids + ")", { method: "DELETE" });
}
await call("meta?on_conflict=id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ id: "locs", data: { list: locs }, updated_at: new Date().toISOString() }]) });
const after = await call("items?select=id", { method: "GET" });
console.log("Done. Items in the database now:", after.length);
