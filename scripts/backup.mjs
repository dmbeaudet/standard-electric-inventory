// Weekly backup of the Supabase data and prints into a folder (the "backups" branch, see
// .github/workflows/backup.yml). Usage: node scripts/backup.mjs <out-dir>
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (the secret key, sb_secret_... or the legacy service_role key).
import { mkdir, writeFile, readFile, stat } from "node:fs/promises";
import { join, dirname } from "node:path";

const out = process.argv[2] || "backup";
const base = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
if (!base || !key) { console.error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (GitHub > Settings > Secrets and variables > Actions)."); process.exit(1); }
// New secret keys go in the apikey header only; legacy service_role JWTs also go in Authorization.
const H = { apikey: key, ...(key.startsWith("eyJ") ? { Authorization: "Bearer " + key } : {}) };

// Core inventory tables, then the business suite's tables (each created by its own supabase/*.sql file).
// Any table that has not been created yet is skipped and listed under "missing" in LAST_BACKUP.json.
const TABLES = ["items", "people", "log", "meta", "jobs", "staff",
  "crew_assign",                                   // Scheduling (crew.sql)
  "time_entries", "pto_grants", "time_managers",   // Time keeping (time.sql)
  "job_costs",                                     // Job performance (jobcost.sql)
  "fleet_vehicles",                                // Fleet maintenance (fleet.sql)
  "markups"];                                      // Drawing markup (markups.sql)
const REQUIRED = new Set(["items", "people", "log", "meta", "staff"]);
const ORDER = { staff: "email", time_managers: "email" };
const summary = { at: new Date().toISOString(), tables: {}, missing: [], prints: { total: 0, new: 0, skipped: [] } };

async function getJSON(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { ...H, ...(opts.headers || {}) } });
  if (!r.ok) throw new Error(url.replace(base, "") + " -> HTTP " + r.status + " " + (await r.text()).slice(0, 200));
  return r.json();
}

await mkdir(join(out, "data"), { recursive: true });
for (const t of TABLES) {
  const rows = [];
  try {
    for (let from = 0; ; from += 1000) {
      const page = await getJSON(`${base}/rest/v1/${t}?select=*&order=${ORDER[t] || "id"}`, { headers: { Range: `${from}-${from + 999}`, "Range-Unit": "items" } });
      rows.push(...page);
      if (page.length < 1000) break;
    }
  } catch (e) {
    if (!REQUIRED.has(t) && /404|PGRST205|42P01|does not exist|schema cache/i.test(e.message)) { console.log(t + " table not created yet, skipping"); summary.missing.push(t); continue; }
    throw e;
  }
  await writeFile(join(out, "data", t + ".json"), JSON.stringify(rows, null, 1) + "\n");
  summary.tables[t] = rows.length;
  console.log(t, rows.length);
}

// Prints: copy each file once (files never change; a new revision is a new file)
async function list(prefix) {
  const all = [];
  for (let offset = 0; ; offset += 100) {
    const page = await getJSON(`${base}/storage/v1/object/list/prints`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefix, limit: 100, offset, sortBy: { column: "name", order: "asc" } }) });
    all.push(...page);
    if (page.length < 100) break;
  }
  return all;
}
const exists = p => stat(p).then(() => true, () => false);
// Walk every folder: <job id>/<print> and <job id>/exports/<check>-pdf|xlsx (saved job PDF and Excel).
// Prints never change, so each is copied once. Saved PDF/Excel files are replaced when someone
// taps "Make a new PDF/Excel", so they are copied again every run (they are small).
async function walk(prefix) {
  for (const o of await list(prefix)) {
    const path = prefix ? prefix + "/" + o.name : o.name;
    if (!o.id) { await walk(path); continue; } // a folder
    if (!prefix) continue; // top level holds one folder per job
    const dest = join(out, "prints", path), saved = path.split("/").includes("exports");
    summary.prints.total++;
    if (!saved && await exists(dest)) continue;
    if ((o.metadata?.size || 0) > 95 * 1024 * 1024) { summary.prints.skipped.push(path + " (over GitHub's 100 MB file limit)"); continue; }
    const r = await fetch(`${base}/storage/v1/object/prints/${path.split("/").map(encodeURIComponent).join("/")}`, { headers: H });
    if (!r.ok) { summary.prints.skipped.push(path + " (HTTP " + r.status + ")"); continue; }
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, Buffer.from(await r.arrayBuffer()));
    summary.prints.new++;
  }
}
try {
  await walk("");
} catch (e) {
  if (/404|not found|Bucket/i.test(e.message)) console.log("prints bucket not created yet, skipping");
  else throw e;
}
console.log("prints", summary.prints);
await writeFile(join(out, "LAST_BACKUP.json"), JSON.stringify(summary, null, 2) + "\n");
await writeFile(join(out, "README.md"), `# Standard Electric inventory backups

Written every week by the "Weekly backup" GitHub Action. Last run: ${summary.at}.

- \`data/*.json\`: every row of each database table. Inventory: items, people, log, meta, jobs, staff. Business suite: crew_assign (scheduling), time_entries, pto_grants, time_managers (time keeping), job_costs (job budgets and costs), fleet_vehicles, markups (drawing markup). Tables not created yet are listed under "missing" in LAST_BACKUP.json. Earlier weeks are in this branch's history.
- \`prints/<job id>/\`: every uploaded print, copied once.
- \`prints/<job id>/exports/\`: the job summary PDF and Excel saved with each material check (latest version; earlier versions are in this branch's history).

To restore a table, the office (or Claude) can upsert these rows back into Supabase with the secret key.
`);
