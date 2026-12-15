/* Time keeping (business suite): manual timesheets, apprentice / license hours, PTO and sick balances.
   Plain ES2020, no build step. Shares the inventory app's Supabase project and sign-in:
     people        the crew list (from Jobs and crew), with level and apprentice year
     jobs          the jobs list (Active jobs)
     crew_assign   who is scheduled where (Scheduling), used to suggest today's job and spot missing time
     meta/time     editable categories, standard day, overtime threshold
     time_entries  NEW (supabase/time.sql): one row per entry
     pto_grants    NEW: PTO / sick hours a manager adds or takes away
     time_managers NEW: who sees the Team and PTO screens
   Without /api/config (opening the file locally) it runs on made-up demo data kept in this browser. */

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/* ---------- dates ---------- */
const ymd = (d) => { const x = new Date(d); return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0"); };
const parseD = (s) => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseD(s); d.setDate(d.getDate() + n); return ymd(d); };
const monday = (s) => { const d = parseD(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(d); };
const today = () => ymd(new Date());
const dayName = (s) => parseD(s).toLocaleDateString(undefined, { weekday: "short" });
const dayLong = (s) => parseD(s).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
const dayShort = (s) => parseD(s).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const monthName = (s) => parseD(s).toLocaleDateString(undefined, { month: "long", year: "numeric" });
const isWeekend = (s) => { const g = parseD(s).getDay(); return g === 0 || g === 6; };
const monthStart = (s) => s.slice(0, 8) + "01";
const monthEnd = (s) => { const d = parseD(monthStart(s)); d.setMonth(d.getMonth() + 1); d.setDate(0); return ymd(d); };
const addMonths = (s, n) => { const d = parseD(monthStart(s)); d.setMonth(d.getMonth() + n); return ymd(d); };
const range = (a, b) => { const r = []; for (let d = a; d <= b; d = addDays(d, 1)) r.push(d); return r; };
const toMin = (t) => { const [h, m] = String(t || "").split(":").map(Number); return isNaN(h) ? null : h * 60 + (m || 0); };
const fmtT = (t) => { const m = toMin(t); if (m == null) return ""; const h = Math.floor(m / 60), mm = m % 60; return ((h + 11) % 12 + 1) + (mm ? ":" + String(mm).padStart(2, "0") : "") + (h < 12 ? "a" : "p"); };

/* ---------- hours ---------- */
const r2 = (n) => Math.round((+n || 0) * 100) / 100;
const fH = (n) => { n = r2(n); return (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, "")); };
const sum = (a, f = (x) => x.hours) => r2(a.reduce((s, x) => s + (+f(x) || 0), 0));

/* ---------- people and jobs ---------- */
const LEVELS = { master: "Master electrician", journeyman: "Journeyman", apprentice: "Apprentice", other: "Helper or office" };
const lvlOf = (p) => (p && p.level) || "other";
const badge = (p) => { const l = lvlOf(p); return l === "master" ? ["M", "m"] : l === "journeyman" ? ["J", "j"] : l === "apprentice" ? ["A" + (p.year || 1), "a"] : ["H", "o"]; };
const lvBadge = (p) => { if (!p) return ""; const [t, c] = badge(p); return `<span class="lv ${c}">${t}</span>`; };
const lvlText = (p) => lvlOf(p) === "apprentice" ? `Apprentice, year ${p.year || 1}` : LEVELS[lvlOf(p)];
const lvlRank = (p) => ({ master: 0, journeyman: 1, apprentice: 2, other: 3 }[lvlOf(p)] ?? 3) * 10 - (+p.year || 0);
const person = (id) => S.people.find((p) => p.id === id);
const crewList = () => S.people.filter((p) => !p.gone).sort((a, b) => lvlRank(a) - lvlRank(b) || a.name.localeCompare(b.name));
const pname = (id) => (person(id) || {}).name || (S.ent.find((e) => e.pid === id) || {}).name || "Someone";
const jobById = (id) => S.jobs.find((j) => j.id === id);
const PALETTE = ["#1d5bbf", "#cf2a1f", "#1d7a3a", "#b7791f", "#7b3fb5", "#0f7f86", "#c2417a", "#4a5560", "#8a6d1f", "#2f6f4f"];
function jobColor(id) { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; }
const openJobs = () => S.jobs.filter((j) => !["Complete", "Lost"].includes(j.status));

/* ---------- entry kinds ---------- */
const KINDS = { job: "Job", general: "General", training: "Training", pto: "PTO", sick: "Sick" };
const KCOL = { general: "#4a5560", training: "#1d5bbf", pto: "#b7791f", sick: "#cf2a1f" };
const entColor = (e) => e.kind === "job" ? jobColor(e.jobId) : KCOL[e.kind];
const entWhat = (e) => e.kind === "job" ? ((jobById(e.jobId) || {}).name || e.job || "Job") : e.kind === "pto" ? "PTO" : e.kind === "sick" ? "Sick" : (e.cat || KINDS[e.kind]);
const entSub = (e) => [e.kind === "job" && e.cat ? e.cat : e.kind === "training" ? "Training" : "", e.start && e.end ? fmtT(e.start) + "–" + fmtT(e.end) + (e.brk ? ` (${e.brk}m break)` : "") : "", e.note].filter(Boolean).join(" · ");
const isWork = (e) => e.kind !== "pto" && e.kind !== "sick";

/* ---------- state and storage ---------- */
const CFG0 = {
  id: "time", day: 10, otWeek: 40,
  workTypes: ["Residential", "Commercial", "Industrial", "Service and repair", "Low voltage and data", "Solar and generators"],
  general: ["Shop and warehouse", "Supply run", "Travel", "Office", "Estimating", "Truck and tool upkeep", "Meeting", "Holiday"],
  training: ["Apprenticeship class", "Continuing ed (CE)", "Safety training", "Code update", "Manufacturer training"],
};
let S = { people: [], jobs: [], asg: [], ent: [], grants: [], cfg: { ...CFG0 }, managers: [], staff: [] };
let sb = null, me = { email: "", name: "", pid: "", mgr: false }, demo = false, missing = false;
const TBL = { ent: "time_entries", grants: "pto_grants" };
const LS = "se.time.demo.v2";

function saveDemo() { if (demo) try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) {} }
function put(key, obj) {
  const arr = S[key], i = arr.findIndex((x) => x.id === obj.id);
  if (i < 0) arr.push(obj); else arr[i] = obj;
  if (demo) return saveDemo();
  if (missing) return toast("Not saved: run supabase/time.sql in Supabase first", 5000);
  sb.from(TBL[key]).upsert({ id: obj.id, data: JSON.parse(JSON.stringify(obj)), updated_at: new Date().toISOString() })
    .then(({ error }) => { if (error) toast("Could not save: " + error.message, 6000); });
}
function drop(key, id) {
  S[key] = S[key].filter((x) => x.id !== id);
  if (demo) return saveDemo();
  sb.from(TBL[key]).delete().eq("id", id).then(({ error }) => { if (error) toast("Could not delete: " + error.message, 6000); });
}
function saveCfg() {
  if (demo) return saveDemo();
  sb.from("meta").upsert({ id: "time", data: { ...S.cfg, id: "time" }, updated_at: new Date().toISOString() })
    .then(({ error }) => { if (error) toast("Could not save: " + error.message, 6000); });
}

/* ---------- balances ---------- */
const grantsOf = (pid, type) => S.grants.filter((g) => g.pid === pid && g.type === type);
const usedOf = (pid, type) => S.ent.filter((e) => e.pid === pid && e.kind === type);
const balance = (pid, type) => r2(sum(grantsOf(pid, type)) - sum(usedOf(pid, type)));
const yr = () => today().slice(0, 4);
const usedYear = (pid, type) => sum(usedOf(pid, type).filter((e) => e.date.startsWith(yr())));
const entOn = (pid, d) => S.ent.filter((e) => e.pid === pid && e.date === d).sort((a, b) => (a.start || "").localeCompare(b.start || "") || a.at - b.at);
const schedOn = (pid, d) => S.asg.filter((a) => a.pid === pid && a.date === d);
const isMissing = (pid, d) => d < today() && !entOn(pid, d).length && schedOn(pid, d).some((a) => a.jobId !== "off");

/* ---------- ui helpers ---------- */
let toastT;
function toast(msg, ms = 2600) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), ms); }
function sheet(html) { $("#sheetBody").innerHTML = html; $("#sheet").hidden = false; }
function closeSheet() { $("#sheet").hidden = true; $("#sheetBody").innerHTML = ""; if (dirty) { dirty = false; route(); } }
let dirty = false;

/* ---------- router ---------- */
const UI = {
  f: null,                 // the entry form on My time
  tv: "week", td: today(), tp: "", tj: "", tk: "",   // Team: view, date, person, job, kind filters
  lp: "", ly: "year",      // Hours log: person, period
};
function route() {
  const h = location.hash.replace(/^#\/?/, "") || "me";
  let page = h.split("/")[0];
  if (["team", "pto", "settings"].includes(page) && !me.mgr) page = "me";
  document.querySelectorAll("[data-mgr]").forEach((a) => (a.hidden = !me.mgr));
  $("#tabs").className = "tabs " + (me.mgr ? "n4" : "n2");
  document.querySelectorAll("#tabs a").forEach((a) => a.classList.toggle("on", a.dataset.tab === (page === "settings" ? "team" : page)));
  const v = $("#view");
  if (page === "log") renderLog(v);
  else if (page === "team") renderTeam(v);
  else if (page === "pto") renderPto(v);
  else if (page === "settings") renderSettings(v);
  else renderMe(v);
  banners();
}
addEventListener("hashchange", () => { route(); scrollTo(0, 0); });
function banners() {
  const b = [];
  if (demo) b.push(`<b>Demo data.</b> Not connected to the company database, so these people, jobs and hours are made up and changes stay in this browser. Viewing as <select id="demoAs" style="width:auto;min-height:32px;padding:2px 8px;font-size:14px;display:inline-block">${crewList().map((p) => `<option value="${esc(p.id)}"${p.id === me.pid ? " selected" : ""}>${esc(p.name)}${S.managers.includes(p.id) ? " (manager)" : ""}</option>`).join("")}</select>`);
  if (missing) b.push("<b>Time keeping needs one database step.</b> In Supabase, open <b>SQL Editor</b>, click <b>New query</b>, paste the file <b>supabase/time.sql</b> from the repo, and click <b>Run</b>. Then reload this page. The manager screens (Team and PTO &amp; sick) show up after that.");
  else if (!demo && !S.managers.length) b.push(`<b>No time-keeping manager yet.</b> The manager screens (everyone's hours, adding PTO and sick hours) only show for managers. <button class="btn blue sm" data-claim style="margin-top:6px">Make me the manager</button>`);
  else if (!demo && !me.pid) b.push(`<b>${esc(me.name)} is not on the crew list yet.</b> Time still saves under your email, but ask the office to add you on Jobs and crew &gt; Crew (with this email) so your hours line up with the schedule.`);
  $("#banner").innerHTML = b.map((x) => `<div class="banner">${x}</div>`).join("");
}
const myKey = () => me.pid || "e:" + me.email;

/* =================== MY TIME =================== */
function newForm(d) {
  const sched = schedOn(myKey(), d).filter((a) => a.jobId !== "off" && jobById(a.jobId));
  const offSched = schedOn(myKey(), d).some((a) => a.jobId === "off");
  const last = S.ent.filter((e) => e.pid === myKey()).sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at)[0];
  const done = sum(entOn(myKey(), d));
  const f = { id: "", date: d, mode: "h", hours: Math.max(0, S.cfg.day - done) || S.cfg.day, start: "07:00", end: "15:30", brk: 30, note: "" };
  if (sched.length) Object.assign(f, { kind: "job", jobId: sched[0].jobId, cat: lastWorkType(sched[0].jobId) });
  else if (offSched) Object.assign(f, { kind: "pto" });
  else if (last) Object.assign(f, { kind: last.kind, jobId: last.jobId || "", cat: last.cat || "" });
  else Object.assign(f, { kind: "job", jobId: "", cat: "" });
  if (f.kind === "job" && f.jobId && !jobById(f.jobId)) f.jobId = "";
  return f;
}
function lastWorkType(jobId) {
  const mine = S.ent.filter((e) => e.pid === myKey() && e.kind === "job" && e.cat).sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at);
  return (mine.find((e) => e.jobId === jobId) || mine[0] || {}).cat || "";
}

function renderMe(v) {
  if (!UI.f) UI.f = newForm(today());
  const k = myKey(), wk = monday(today());
  const pto = balance(k, "pto"), sick = balance(k, "sick");
  const weekEnt = S.ent.filter((e) => e.pid === k && e.date >= wk && e.date <= addDays(wk, 6));
  const wkHrs = sum(weekEnt), wkWork = sum(weekEnt.filter(isWork));
  let h = `<div class="head"><span class="tape">Time keeping</span></div>
    <div class="tiles">
      <button class="tile${pto < 0 ? " neg" : ""}" style="--c:var(--amber)" data-hist="${esc(k)}|pto"><span class="k">PTO left</span><span class="v">${fH(pto)}<small>h</small></span><span class="s">≈ ${fH(r2(pto / S.cfg.day))} days</span></button>
      <button class="tile${sick < 0 ? " neg" : ""}" style="--c:var(--red)" data-hist="${esc(k)}|sick"><span class="k">Sick left</span><span class="v">${fH(sick)}<small>h</small></span><span class="s">≈ ${fH(r2(sick / S.cfg.day))} days</span></button>
      <a class="tile" style="--c:var(--blue)" href="#/log"><span class="k">This week</span><span class="v">${fH(wkHrs)}<small>h</small></span><span class="s">${wkWork > S.cfg.otWeek ? `<b style="color:var(--red)">${fH(wkWork - S.cfg.otWeek)} h overtime</b>` : `${fH(Math.max(0, S.cfg.otWeek - wkWork))} h to ${S.cfg.otWeek}`}</span></a>
    </div>
    ${me.mgr ? `<div class="card mgrbar"><b>Manager</b><a class="btn alt sm" href="#/team">Team timesheets</a><a class="btn alt sm" href="#/pto">Add PTO / sick hours</a></div>` : ""}
    <div class="card ef" id="ef">${formHtml(UI.f)}</div>`;
  // this week, newest day first; past weekdays with nothing get a reminder row
  const days = range(wk, addDays(wk, 6)).filter((d) => d <= today() || entOn(k, d).length).reverse();
  h += `<h2 class="sect">This week<span class="sp"></span><button class="linkbtn" data-copyday>Copy last workday</button></h2>`;
  h += days.map((d) => {
    const E = entOn(k, d), t = sum(E);
    if (!E.length && (isWeekend(d) || (parseD(d).getDay() === 5 && !isMissing(k, d)))) return ""; // Mon-Thu is the standard week; an empty Friday is not a missing day
    return `<div class="dayh${d === today() ? " today" : ""}"><span>${esc(dayName(d))} ${esc(dayShort(d))}${d === today() ? " · Today" : ""}</span><span class="sp"></span><span class="t">${E.length ? fH(t) + " h" : ""}</span></div>`
      + (E.map(entRow).join("") || `<button class="miss${isMissing(k, d) ? " red" : ""}" data-fday="${d}">${isMissing(k, d) ? "⚠ You were scheduled. " : ""}No time yet. Tap to add.</button>`);
  }).join("");
  const older = S.ent.filter((e) => e.pid === k && e.date < wk).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12);
  if (older.length) h += `<h2 class="sect">Earlier</h2>` + older.map((e) => entRow(e, true)).join("");
  v.innerHTML = h;
}
function entRow(e, withDate) {
  return `<button class="ent" style="--c:${entColor(e)}" data-ent="${esc(e.id)}"><span class="h">${fH(e.hours)}<small>hrs</small></span>
    <span><div class="w">${esc(entWhat(e))}</div><div class="m">${withDate ? esc(dayName(e.date) + " " + dayShort(e.date)) + (entSub(e) ? " · " : "") : ""}${esc(entSub(e)) || (withDate ? "" : esc(KINDS[e.kind]))}</div></span>
    <span class="note">${e.by && e.by !== me.name && e.by !== e.name ? "by " + esc(e.by) : ""}›</span></button>`;
}

function formHtml(f, opts = {}) {
  const k = opts.pid || myKey(), wk = monday(today());
  const dayChips = range(addDays(today(), -6), today()).filter((d) => !isWeekend(d) || d === f.date || d === today());
  const sched = schedOn(k, f.date).filter((a) => a.jobId !== "off").map((a) => a.jobId);
  const recent = [...new Set(S.ent.filter((e) => e.pid === k && e.kind === "job" && e.date >= addDays(today(), -21)).sort((a, b) => b.date.localeCompare(a.date)).map((e) => e.jobId))];
  const working = S.jobs.filter((j) => ["Awarded", "In progress"].includes(j.status)).map((j) => j.id);
  let jobIds = [...new Set([...sched, ...recent, ...working])].filter((id) => jobById(id)).slice(0, 7);
  if (f.jobId && !jobIds.includes(f.jobId) && jobById(f.jobId)) jobIds.push(f.jobId);
  const otherJobs = openJobs().filter((j) => !jobIds.includes(j.id)).sort((a, b) => a.name.localeCompare(b.name));
  const done = sum(entOn(k, f.date).filter((e) => e.id !== f.id));
  const chip = (attr, val, label, on, cls = "", style = "") => `<button type="button" class="chip ${cls}${on ? " on" : ""}" ${attr}="${esc(val)}"${style ? ` style="${style}"` : ""}>${label}</button>`;
  let h = "";
  if (opts.who) h += `<div class="lbl">Who</div><select id="fWho">${opts.who}</select>`;
  h += `<div class="lbl">Day${done ? ` <span style="text-transform:none;letter-spacing:0;font-weight:600">· ${fH(done)} h already logged</span>` : ""}</div><div class="chips">`
    + dayChips.map((d) => chip("data-fday", d, d === today() ? "Today" : d === addDays(today(), -1) ? "Yesterday" : dayName(d) + " " + parseD(d).getDate(), f.date === d)).join("")
    + (dayChips.includes(f.date) ? "" : chip("data-fday", f.date, dayShort(f.date), true))
    + `<label class="chip" style="position:relative">Other date…<input type="date" id="fDate" value="${esc(f.date)}" max="${addDays(today(), 60)}" style="position:absolute;inset:0;opacity:0;min-height:0"></label></div>`;
  h += `<div class="lbl">Hours <button type="button" class="linkbtn" style="text-transform:none;letter-spacing:0;margin-left:6px;font-family:Barlow" data-fmode="${f.mode === "h" ? "se" : "h"}">${f.mode === "h" ? "Use start and end time" : "Just type hours"}</button></div>`;
  if (f.mode === "h") h += `<div class="hrsrow">${[S.cfg.day, 10, 8, 4, 2].filter((x, i, a) => a.indexOf(x) === i).map((n) => chip("data-fhrs", n, n, +f.hours === n, "big")).join("")}<input id="fHours" type="number" inputmode="decimal" step="0.25" min="0" max="24" value="${esc(f.hours)}" aria-label="Hours"></div>`;
  else h += `<div class="serow"><label>Start<input id="fStart" type="time" value="${esc(f.start)}"></label><label>End<input id="fEnd" type="time" value="${esc(f.end)}"></label><label>Break (min)<input id="fBrk" type="number" inputmode="numeric" step="5" min="0" value="${esc(f.brk)}"></label></div><p class="note" style="margin:6px 0 0">= <b id="fSeH">${fH(seHours(f))}</b> hours</p>`;
  h += `<div class="lbl">For</div><div class="chips">`
    + jobIds.map((id) => chip("data-fjob", id, esc(jobById(id).name) + (sched.includes(id) ? ` <small>Scheduled</small>` : ""), f.kind === "job" && f.jobId === id, "job", `--c:${jobColor(id)}`)).join("")
    + (otherJobs.length ? `<label class="chip" style="position:relative">Other job…<select id="fOtherJob" style="position:absolute;inset:0;opacity:0;min-height:0"><option value="">Pick a job</option>${otherJobs.map((j) => `<option value="${esc(j.id)}">${esc(j.name)} · ${esc(j.status || "")}</option>`).join("")}</select></label>` : "")
    + `</div><div class="chips" style="margin-top:6px">`
    + ["general", "training", "pto", "sick"].map((kk) => chip("data-fkind", kk, KINDS[kk] === "General" ? "General (no job)" : KINDS[kk], f.kind === kk, "k-" + kk)).join("") + `</div>`;
  if (f.kind === "job") h += `<div class="lbl">Work type <span style="text-transform:none;letter-spacing:0;font-weight:500">for apprentice hours</span></div><div class="chips">${S.cfg.workTypes.map((c) => chip("data-fcat", c, esc(c), f.cat === c)).join("")}</div>`;
  if (f.kind === "general") h += `<div class="lbl">Category</div><div class="chips">${S.cfg.general.map((c) => chip("data-fcat", c, esc(c), f.cat === c)).join("")}</div>`;
  if (f.kind === "training") h += `<div class="lbl">Training</div><div class="chips">${S.cfg.training.map((c) => chip("data-fcat", c, esc(c), f.cat === c)).join("")}</div>`;
  if (f.kind === "pto" || f.kind === "sick") { const b = balance(k, f.kind) + (f.id ? +((S.ent.find((e) => e.id === f.id) || {}).hours || 0) : 0); h += `<p class="note" style="margin:8px 0 0">${f.kind === "pto" ? "PTO" : "Sick"} left before this: <b>${fH(b)} h</b>${b - fhours(f) < 0 ? ` · <b style="color:var(--red)">this would go ${fH(b - fhours(f))} h</b>` : ` · after: ${fH(b - fhours(f))} h`}</p>`; }
  h += `<div class="lbl">Note <span style="text-transform:none;letter-spacing:0;font-weight:500">(optional)</span></div><input id="fNote" value="${esc(f.note)}" placeholder="${f.kind === "training" ? "Course name, instructor, certificate #" : f.kind === "job" ? "What you worked on, e.g. rough-in 2nd floor" : "Anything the office should know"}">`;
  h += `<div class="savebar"><button class="btn blue" data-fsave>${saveLabel(f)}</button></div>`;
  if (f.id) h += `<div class="btns" style="margin-top:8px"><button class="btn red sm" data-fdel="${esc(f.id)}">Delete this entry</button></div>`;
  return h;
}
const seHours = (f) => { const a = toMin(f.start), b = toMin(f.end); if (a == null || b == null) return 0; let m = b - a; if (m < 0) m += 1440; return r2(Math.max(0, m - (+f.brk || 0)) / 60); };
const fhours = (f) => f.mode === "se" ? seHours(f) : r2(f.hours);
function saveLabel(f) {
  const hh = fhours(f), what = f.kind === "job" ? (jobById(f.jobId) || {}).name : f.kind === "pto" ? "PTO" : f.kind === "sick" ? "Sick" : f.cat;
  return `${f.id ? "Update" : "Save"} ${fH(hh)} h${what ? " · " + esc(what) : ""}`;
}
function rerenderForm() {
  const host = $("#sheet").hidden ? $("#ef") : $("#sfEf");
  if (!host) return;
  host.innerHTML = formHtml(UI.f, UI.fo || {});
}
// the entry form can be on the page and in the edit sheet at once, so read the one that is showing
const fq = (sel) => (!$("#sheet").hidden && $("#sfEf") ? $("#sfEf") : ($("#ef") || document)).querySelector(sel);
function readForm() {
  const f = UI.f; if (!f) return;
  if (fq("#fHours")) f.hours = fq("#fHours").value;
  if (fq("#fStart")) { f.start = fq("#fStart").value; f.end = fq("#fEnd").value; f.brk = fq("#fBrk").value; }
  if (fq("#fNote")) f.note = fq("#fNote").value;
  if (fq("#fWho")) f.pid = fq("#fWho").value;
}
function saveForm() {
  readForm();
  const f = UI.f, hours = fhours(f), pid = f.pid || myKey();
  if (!(hours > 0)) return toast("Type the hours first");
  if (hours > 24) return toast("That is more than 24 hours");
  if (f.kind === "job" && !f.jobId) return toast("Pick the job");
  if ((f.kind === "general" || f.kind === "training") && !f.cat) return toast("Pick a " + (f.kind === "training" ? "training type" : "category"));
  const day = sum(entOn(pid, f.date).filter((e) => e.id !== f.id)) + hours;
  const old = f.id ? S.ent.find((e) => e.id === f.id) : null;
  const p = person(pid);
  const e = {
    id: f.id || uid("t"), pid, email: (p?.email || (pid === myKey() ? me.email : "") || old?.email || "").toLowerCase(), name: p?.name || (pid === myKey() ? me.name : old?.name || ""),
    date: f.date, hours, kind: f.kind, jobId: f.kind === "job" ? f.jobId : "", job: f.kind === "job" ? (jobById(f.jobId) || {}).name || "" : "",
    cat: ["job", "general", "training"].includes(f.kind) ? f.cat || "" : "", note: (f.note || "").trim(),
    start: f.mode === "se" ? f.start : "", end: f.mode === "se" ? f.end : "", brk: f.mode === "se" ? +f.brk || 0 : 0,
    by: old?.by || me.name, at: old?.at || Date.now(), edited: old ? Date.now() : undefined, editedBy: old ? me.name : undefined,
  };
  put("ent", e);
  toast(`${old ? "Updated" : "Saved"} ${fH(hours)} h · ${dayShort(f.date)}${day > 16 ? ` · ${fH(day)} h that day, check it` : ""}`);
  if (!$("#sheet").hidden) { UI.f = UI.keepF || null; UI.keepF = null; UI.fo = null; $("#sheet").hidden = true; route(); return; }
  UI.f = newForm(f.date);
  route();
}
function editSheet(id, pidForNew, d) {
  const e = id ? S.ent.find((x) => x.id === id) : null;
  UI.keepF = $("#sheet").hidden ? UI.f : UI.keepF;
  if (e) UI.f = { id: e.id, pid: e.pid, date: e.date, mode: e.start && e.end ? "se" : "h", hours: e.hours, start: e.start || "07:00", end: e.end || "15:30", brk: e.start && e.end ? +e.brk || 0 : 30, kind: e.kind, jobId: e.jobId || "", cat: e.cat || "", note: e.note || "" };
  else { UI.f = { ...newForm(d || today()), pid: pidForNew }; }
  const pid = UI.f.pid || myKey();
  const who = me.mgr && (pid !== myKey() || pidForNew !== undefined) ? crewList().map((p) => `<option value="${esc(p.id)}"${p.id === pid ? " selected" : ""}>${esc(p.name)}</option>`).join("") : "";
  UI.fo = { pid, who };
  const p = person(pid);
  sheet(`<h2>${e ? "Edit time" : "Add time"}</h2><p class="note" style="margin-top:0">${esc(p ? p.name : e?.name || me.name)}${e && e.by ? ` · entered by ${esc(e.by)}` : ""}${e && e.editedBy ? `, changed by ${esc(e.editedBy)}` : ""}</p><div class="ef" id="sfEf" style="padding:6px 0 0">${formHtml(UI.f, UI.fo)}</div>`);
}
function closeEditSheet() { if (UI.keepF !== undefined && UI.keepF !== null) { UI.f = UI.keepF; } UI.keepF = null; UI.fo = null; }
function copyLastDay() {
  const k = myKey(), d = UI.f?.date || today();
  const prev = [...new Set(S.ent.filter((e) => e.pid === k && e.date < d).map((e) => e.date))].sort().pop();
  if (!prev) return toast("Nothing earlier to copy");
  const src = entOn(k, prev);
  if (entOn(k, d).length && !confirmCopy) { confirmCopy = true; toast(`${dayShort(d)} already has time. Tap again to add ${dayShort(prev)}'s entries too.`, 4000); return; }
  confirmCopy = false;
  src.forEach((e) => put("ent", { ...e, id: uid("t"), date: d, by: me.name, at: Date.now(), edited: undefined, editedBy: undefined }));
  toast(`Copied ${src.length} entr${src.length === 1 ? "y" : "ies"} (${fH(sum(src))} h) from ${dayName(prev)} to ${dayShort(d)}`);
  UI.f = newForm(d); route();
}
let confirmCopy = false;

/* history sheet (PTO / sick) */
function histSheet(pid, type) {
  const rows = [...grantsOf(pid, type).map((g) => ({ d: g.date, n: +g.hours, t: g.note || (g.hours >= 0 ? "Added" : "Taken away"), by: g.by, gid: g.id })),
    ...usedOf(pid, type).map((e) => ({ d: e.date, n: -e.hours, t: e.note || (type === "pto" ? "PTO taken" : "Sick day"), eid: e.id }))].sort((a, b) => a.d.localeCompare(b.d) || b.n - a.n);
  let run = 0; rows.forEach((r) => (r.bal = run = r2(run + r.n)));
  const label = type === "pto" ? "PTO" : "Sick";
  sheet(`<h2>${esc(pname(pid))} · ${label}</h2><p class="note" style="margin-top:0"><b style="font-size:18px;color:var(--ink)">${fH(balance(pid, type))} h left</b> · used ${fH(usedYear(pid, type))} h in ${yr()}</p>
    ${me.mgr ? `<div class="btns" style="margin:8px 0 10px"><button class="btn blue sm" data-grant="${esc(pid)}|${type}">+ Add ${label} hours</button></div>` : ""}
    <table class="hist"><tr><th>Date</th><th>What</th><th class="n">Hours</th><th class="n">Left</th></tr>
    ${rows.slice().reverse().map((r) => `<tr><td>${esc(dayShort(r.d))}<div class="note">${esc(r.d.slice(0, 4))}</div></td><td>${esc(r.t)}${r.by ? `<div class="note">by ${esc(r.by)}</div>` : ""}${me.mgr && r.gid ? ` <button class="linkbtn" style="color:var(--red);font-size:13px" data-grantdel="${esc(r.gid)}">remove</button>` : ""}</td><td class="n ${r.n >= 0 ? "plus" : "minus"}">${r.n >= 0 ? "+" : "−"}${fH(Math.abs(r.n))}</td><td class="n">${fH(r.bal)}</td></tr>`).join("") || `<tr><td colspan="4" class="note">Nothing yet. ${me.mgr ? "Add hours above." : "The office adds hours here."}</td></tr>`}</table>`);
}

/* =================== HOURS LOG (apprenticeship / license) =================== */
function logPeriod() {
  const y = +yr();
  if (UI.ly === "last") return [`${y - 1}-01-01`, `${y - 1}-12-31`, String(y - 1)];
  if (UI.ly === "all") return ["0000-01-01", "9999-12-31", "All time"];
  return [`${y}-01-01`, `${y}-12-31`, String(y)];
}
function renderLog(v) {
  const pid = me.mgr && UI.lp ? UI.lp : myKey(), p = person(pid);
  const [a, b, label] = logPeriod();
  const E = S.ent.filter((e) => e.pid === pid && e.date >= a && e.date <= b);
  const job = E.filter((e) => e.kind === "job"), tr = E.filter((e) => e.kind === "training"), gen = E.filter((e) => e.kind === "general");
  const allJob = S.ent.filter((e) => e.pid === pid && e.kind === "job");
  let h = `<div class="head"><span class="tape">Hours log</span><span class="sp"></span>${me.mgr ? `<select id="logWho" style="width:auto">${crewList().map((x) => `<option value="${esc(x.id)}"${x.id === pid ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</select>` : ""}</div>
    <p class="note" style="margin-top:-4px">On-the-job hours by work type, plus classes and continuing ed, for apprenticeship and license records. ${p ? lvBadge(p) + " " + esc(lvlText(p)) : ""}</p>
    <div class="chips">${[["year", "This year"], ["last", "Last year"], ["all", "All time"]].map(([k, l]) => `<button class="chip${UI.ly === k ? " on" : ""}" data-ly="${k}">${l}</button>`).join("")}</div>
    <div class="kpis"><div><b>${fH(sum(job))}</b><span>On the job</span></div><div><b>${fH(sum(tr))}</b><span>Training</span></div><div><b>${fH(sum(allJob))}</b><span>OJT, all time</span></div><div><b>${fH(sum(E.filter(isWork)))}</b><span>All work ${esc(label)}</span></div></div>`;
  const by = (arr, f) => { const m = {}; arr.forEach((e) => { const k = f(e) || "Not tagged"; m[k] = r2((m[k] || 0) + e.hours); }); return Object.entries(m).sort((x, y) => y[1] - x[1]); };
  const tbl = (rows, total, cap) => `<table class="lic"><tr><th>${cap}</th><th class="n">Hours</th></tr>${rows.map(([k, n]) => `<tr><td>${esc(k)}${k === "Not tagged" ? ` <span class="note">(tap an entry to add a work type)</span>` : ""}</td><td class="n">${fH(n)}</td></tr>`).join("") || `<tr><td class="note" colspan="2">None in ${esc(label)}</td></tr>`}<tr class="sum"><td>Total</td><td class="n">${fH(total)}</td></tr></table>`;
  h += `<h2 class="sect">On-the-job hours by work type</h2><div class="card">${tbl(by(job, (e) => e.cat), sum(job), "Work type")}</div>`;
  h += `<h2 class="sect">Classes and training</h2><div class="card">${tbl(by(tr, (e) => e.cat), sum(tr), "Training")}</div>`;
  // month by month
  const months = [...new Set(E.filter(isWork).map((e) => e.date.slice(0, 7)))].sort().reverse();
  if (months.length) h += `<h2 class="sect">Month by month</h2><div class="card" style="overflow-x:auto;padding:6px 12px"><table class="lic"><tr><th>Month</th><th class="n">On job</th><th class="n">Training</th><th class="n">General</th></tr>${months.map((m) => { const M = E.filter((e) => e.date.startsWith(m)); return `<tr><td>${esc(monthName(m + "-01"))}</td><td class="n">${fH(sum(M.filter((e) => e.kind === "job")))}</td><td class="n">${fH(sum(M.filter((e) => e.kind === "training")))}</td><td class="n">${fH(sum(M.filter((e) => e.kind === "general")))}</td></tr>`; }).join("")}</table></div>`;
  h += `<div class="btns" style="margin-top:14px"><button class="btn alt" data-xlog="${esc(pid)}">Export to Excel</button></div>
    <p class="note">The Excel file has a work-type by month table and every entry with job, date and note, which is what apprenticeship and license paperwork usually asks for.</p>`;
  if (gen.length) h += `<p class="note">${fH(sum(gen))} general hours (shop, travel, office) are not counted as on-the-job hours.</p>`;
  v.innerHTML = h;
}

/* =================== TEAM (manager) =================== */
function teamRange() {
  const d = UI.td;
  if (UI.tv === "day") return [d, d];
  if (UI.tv === "month") return [monthStart(d), monthEnd(d)];
  return [monday(d), addDays(monday(d), 6)];
}
function teamEntries() {
  const [a, b] = teamRange();
  return S.ent.filter((e) => e.date >= a && e.date <= b && (!UI.tp || e.pid === UI.tp) && (!UI.tj || e.jobId === UI.tj) && (!UI.tk || e.kind === UI.tk));
}
function teamPeople(E) {
  const ids = new Set(crewList().map((p) => p.id)); E.forEach((e) => ids.add(e.pid));
  let L = [...ids].map((id) => person(id) || { id, name: pname(id), level: "other" }).filter((p) => !p.gone || E.some((e) => e.pid === p.id));
  if (UI.tp) L = L.filter((p) => p.id === UI.tp);
  if (UI.tj || UI.tk) L = L.filter((p) => E.some((e) => e.pid === p.id));
  return L.sort((a, b) => lvlRank(a) - lvlRank(b) || a.name.localeCompare(b.name));
}
const otOf = (pid, wkStart) => { const w = sum(S.ent.filter((e) => e.pid === pid && e.date >= wkStart && e.date <= addDays(wkStart, 6) && isWork(e))); return r2(Math.max(0, w - S.cfg.otWeek)); };

function renderTeam(v) {
  const [a, b] = teamRange(), E = teamEntries(), P = teamPeople(E);
  const title = UI.tv === "day" ? dayLong(a) : UI.tv === "week" ? `Week of ${dayShort(a)}` : monthName(a);
  const cur = UI.tv === "day" ? a === today() : UI.tv === "week" ? a === monday(today()) : a === monthStart(today());
  const step = (n) => UI.tv === "day" ? addDays(a, n) : UI.tv === "week" ? addDays(a, 7 * n) : addMonths(a, n);
  const weeks = [...new Set(range(a, b).map(monday))];
  const ot = r2(P.reduce((s, p) => s + weeks.reduce((t, w) => t + otOf(p.id, w), 0), 0));
  const gaps = UI.tk || UI.tj ? [] : P.flatMap((p) => range(a, b).filter((d) => isMissing(p.id, d)).map((d) => [p, d]));
  let h = `<div class="head"><span class="tape">Team time</span><span class="sp"></span>
    <div class="seg">${["day", "week", "month"].map((k) => `<button data-tv="${k}" class="${UI.tv === k ? "on" : ""}">${k[0].toUpperCase() + k.slice(1)}</button>`).join("")}</div>
    <a class="iconbtn" href="#/settings" aria-label="Settings" title="Categories and managers" style="text-decoration:none">⚙</a></div>
    <div class="datebar"><button class="iconbtn" data-td="${step(-1)}" aria-label="Earlier">‹</button><div class="d">${esc(title)}<small>${cur ? (UI.tv === "day" ? "Today" : UI.tv === "week" ? "This week" : "This month") : `<button class="chip" data-td="${today()}" style="min-height:26px;padding:1px 10px;font-size:13px">Back to today</button>`}</small></div><button class="iconbtn" data-td="${step(1)}" aria-label="Later">›</button></div>
    <div class="filters">
      <select id="ftP" aria-label="Person"><option value="">Everyone</option>${crewList().map((p) => `<option value="${esc(p.id)}"${UI.tp === p.id ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
      <select id="ftJ" aria-label="Job"><option value="">All jobs</option>${S.jobs.slice().sort((x, y) => x.name.localeCompare(y.name)).map((j) => `<option value="${esc(j.id)}"${UI.tj === j.id ? " selected" : ""}>${esc(j.name)}</option>`).join("")}</select>
      <select id="ftK" aria-label="Type"><option value="">All types</option>${Object.entries(KINDS).map(([k, l]) => `<option value="${k}"${UI.tk === k ? " selected" : ""}>${l}</option>`).join("")}</select>
    </div>
    <div class="kpis"><div><b>${fH(sum(E))}</b><span>Total hours</span></div><div><b>${fH(sum(E.filter((e) => e.kind === "job")))}</b><span>On jobs</span></div><div><b>${fH(sum(E.filter((e) => !isWork(e))))}</b><span>PTO and sick</span></div><div><b style="color:${ot ? "var(--red)" : "inherit"}">${fH(ot)}</b><span>Overtime (&gt;${S.cfg.otWeek}/wk)</span></div></div>`;
  if (gaps.length) h += `<div class="flag amber">⚠ <span><b>${gaps.length} missing day${gaps.length > 1 ? "s" : ""}:</b> scheduled but no time logged. ${gaps.slice(0, 6).map(([p, d]) => `<button class="linkbtn" style="color:inherit;text-decoration:underline" data-addfor="${esc(p.id)}|${d}">${esc(p.name)} ${esc(dayName(d))}</button>`).join(", ")}${gaps.length > 6 ? " …" : ""}</span></div>`;

  if (UI.tv === "day") {
    h += P.map((p) => { const L = E.filter((e) => e.pid === p.id && e.date === a); const sch = schedOn(p.id, a).filter((x) => x.jobId !== "off").map((x) => (jobById(x.jobId) || {}).name).filter(Boolean);
      return `<div class="dayh"><span>${lvBadge(p)} ${esc(p.name)}</span><span class="sp"></span><span class="t">${L.length ? fH(sum(L)) + " h" : ""}</span></div>` + (L.map((e) => entRow(e)).join("") || `<button class="miss${isMissing(p.id, a) ? " red" : ""}" data-addfor="${esc(p.id)}|${a}">${sch.length ? `Scheduled on ${esc(sch.join(", "))}. ` : ""}No time logged. Tap to add for ${esc(p.name)}.</button>`); }).join("");
  } else {
    const cols = UI.tv === "week" ? range(a, b).map((d) => ({ k: d, a: d, b: d, l: `${dayName(d)}<br><span style="font-weight:600;font-size:12px">${parseD(d).getDate()}</span>`, we: isWeekend(d) }))
      : weeks.map((w) => ({ k: w, a: w < a ? a : w, b: addDays(w, 6) > b ? b : addDays(w, 6), l: `Wk ${parseD(w < a ? a : w).getDate()}–${parseD(addDays(w, 6) > b ? b : addDays(w, 6)).getDate()}`, w }));
    h += `<div class="gridwrap"><table class="ts"><thead><tr><th class="p">Crew</th>${cols.map((c) => `<th class="${c.k === today() ? "today" : ""}">${c.l}</th>`).join("")}<th>Total</th><th>OT</th><th>PTO/<br>sick</th></tr></thead><tbody>`;
    h += P.map((p) => {
      const L = E.filter((e) => e.pid === p.id);
      const pOt = weeks.reduce((t, w) => t + otOf(p.id, w), 0);
      return `<tr><th class="p">${lvBadge(p)} ${esc(p.name)}</th>${cols.map((c) => {
        const C = L.filter((e) => e.date >= c.a && e.date <= c.b), n = sum(C);
        const cls = [c.we ? "we" : "", C.some((e) => e.kind === "sick") ? "sick" : C.some((e) => e.kind === "pto") ? "pto" : "", UI.tv === "week" && !C.length && isMissing(p.id, c.a) ? "gap" : ""].join(" ");
        const sub = UI.tv === "week" && C.length ? (C.length === 1 ? entWhat(C[0]) : C.length + " entries") : "";
        return `<td class="${cls}"><button data-cell="${esc(p.id)}|${c.a}|${c.b}" aria-label="${esc(p.name)}">${n ? fH(n) : UI.tv === "week" && isMissing(p.id, c.a) ? "–" : `<span style="color:var(--line)">·</span>`}${sub ? `<small>${esc(sub.length > 14 ? sub.slice(0, 13) + "…" : sub)}</small>` : ""}</button></td>`;
      }).join("")}<td class="tot">${fH(sum(L))}</td><td class="ot">${pOt ? fH(pOt) : ""}</td><td class="tot" style="background:none;font-weight:600">${sum(L.filter((e) => !isWork(e))) ? fH(sum(L.filter((e) => !isWork(e)))) : ""}</td></tr>`;
    }).join("") || `<tr><td colspan="${cols.length + 4}" class="note" style="padding:14px">No time matches these filters.</td></tr>`;
    h += `</tbody><tfoot><tr><th class="p">Total</th>${cols.map((c) => `<td>${fH(sum(E.filter((e) => e.date >= c.a && e.date <= c.b)))}</td>`).join("")}<td>${fH(sum(E))}</td><td style="color:var(--red)">${ot ? fH(ot) : ""}</td><td>${fH(sum(E.filter((e) => !isWork(e))))}</td></tr></tfoot></table></div>
      <p class="note">Tap a square to see or fix entries. Shaded: PTO (gold) or sick (red). “missing”: scheduled on a job but nothing logged.</p>`;
  }
  // totals by job and by category
  const tot = sum(E) || 1;
  const byJob = {}; E.filter((e) => e.kind === "job").forEach((e) => { byJob[e.jobId] = r2((byJob[e.jobId] || 0) + e.hours); });
  const byCat = {}; E.forEach((e) => { const k = e.kind === "job" ? "Job: " + (e.cat || "work type not set") : e.kind === "pto" ? "PTO" : e.kind === "sick" ? "Sick" : KINDS[e.kind] + ": " + (e.cat || "other"); byCat[k] = r2((byCat[k] || 0) + e.hours); });
  const bars = (o, col, nameOf) => `<div class="bars">${Object.entries(o).sort((x, y) => y[1] - x[1]).map(([k, n]) => `<div class="br" style="--c:${col(k)}"><span class="n">${nameOf(k)}</span><span class="h">${fH(n)}</span><span class="b"><i style="width:${Math.max(2, (n / tot) * 100)}%"></i></span></div>`).join("") || `<p class="note">Nothing in this range.</p>`}</div>`;
  h += `<div class="two"><div><h2 class="sect">Hours by job</h2><div class="card">${bars(byJob, jobColor, (id) => `<a href="#/team" data-ftj="${esc(id)}" style="color:inherit">${esc((jobById(id) || {}).name || (E.find((e) => e.jobId === id) || {}).job || "Job")}</a>`)}</div></div>
    <div><h2 class="sect">Hours by category</h2><div class="card">${bars(byCat, (k) => k.startsWith("Job") ? "#1d7a3a" : k.startsWith("Training") ? KCOL.training : k === "PTO" ? KCOL.pto : k === "Sick" ? KCOL.sick : KCOL.general, esc)}</div></div></div>`;
  h += `<div class="btns" style="margin-top:14px"><button class="btn blue" data-addfor="|${UI.tv === "day" ? a : today() > b ? b : today() < a ? a : today()}">+ Add time for someone</button><button class="btn alt" data-xteam>Export to Excel</button></div>`;
  const list = E.slice().sort((x, y) => y.date.localeCompare(x.date) || pname(x.pid).localeCompare(pname(y.pid)));
  if (UI.tv !== "day" && list.length) h += `<details style="margin-top:14px"><summary class="sect" style="cursor:pointer">All entries (${list.length})</summary>${list.slice(0, 300).map((e) => entRow({ ...e, note: pname(e.pid) + (e.note ? " · " + e.note : "") }, true).replace(`data-ent="${esc(e.id)}"`, `data-ent="${esc(e.id)}"`)).join("")}</details>`;
  v.innerHTML = h;
}
function cellSheet(pid, a, b) {
  const L = S.ent.filter((e) => e.pid === pid && e.date >= a && e.date <= b).sort((x, y) => x.date.localeCompare(y.date));
  const sch = a === b ? schedOn(pid, a).map((x) => x.jobId === "off" ? "Off" : (jobById(x.jobId) || {}).name).filter(Boolean) : [];
  sheet(`<h2>${lvBadge(person(pid))} ${esc(pname(pid))}</h2><p class="note" style="margin-top:0">${a === b ? esc(dayLong(a)) : esc(dayShort(a) + " – " + dayShort(b))} · <b>${fH(sum(L))} h</b>${sch.length ? ` · scheduled: ${esc(sch.join(", "))}` : ""}</p>
    ${L.map((e) => entRow(e, a !== b)).join("") || `<p class="empty">No time logged.</p>`}
    <div class="btns" style="margin-top:10px"><button class="btn blue" data-addfor="${esc(pid)}|${a}">+ Add time</button></div>`);
}

/* =================== PTO & SICK (manager) =================== */
function renderPto(v) {
  const P = crewList();
  let h = `<div class="head"><span class="tape">PTO &amp; sick</span><span class="sp"></span><button class="btn blue sm" data-grantall>+ Add to everyone</button></div>
    <p class="note" style="margin-top:-4px">Add hours when they are earned or at the start of the year. PTO and sick entries on timesheets subtract automatically. Tap a balance for its history.</p>`;
  h += P.map((p) => {
    const pto = balance(p.id, "pto"), sick = balance(p.id, "sick");
    return `<div class="card pp"><span class="nm">${lvBadge(p)} ${esc(p.name)}</span>
      <button class="bal${pto < 0 ? " neg" : ""}" data-hist="${esc(p.id)}|pto"><b>${fH(pto)}</b><span>PTO left</span></button>
      <button class="bal${sick < 0 ? " neg" : ""}" data-hist="${esc(p.id)}|sick"><b>${fH(sick)}</b><span>Sick left</span></button>
      <div class="act"><span class="note" style="flex:1;align-self:center">Used in ${yr()}: ${fH(usedYear(p.id, "pto"))} h PTO, ${fH(usedYear(p.id, "sick"))} h sick</span><button class="btn alt sm" data-grant="${esc(p.id)}|pto">+ PTO</button><button class="btn alt sm" data-grant="${esc(p.id)}|sick">+ Sick</button></div></div>`;
  }).join("") || `<div class="empty">No crew yet. Add people on Jobs and crew &gt; Crew.</div>`;
  v.innerHTML = h;
}
function grantSheet(pid, type, all) {
  const P = crewList();
  sheet(`<h2>${all ? "Add hours to everyone" : "Add hours · " + esc(pname(pid))}</h2>
    <div class="seg" style="margin:8px 0 4px"><button data-gtype="pto" class="${type === "pto" ? "on" : ""}">PTO</button><button data-gtype="sick" class="${type === "sick" ? "on" : ""}">Sick</button></div>
    <input type="hidden" id="gType" value="${type}">
    <div class="form" style="margin-top:10px">
      <label>Hours<input id="gHours" type="number" inputmode="decimal" step="0.25" value="${type === "sick" ? 8 : 40}"></label>
      <label>Date<input id="gDate" type="date" value="${today()}"></label>
      <div class="w chips" style="flex-wrap:wrap">${[4, 8, 16, 24, 40, 80].map((n) => `<button class="chip" data-gq="${n}">${n} h</button>`).join("")}</div>
      <label class="w">Note<input id="gNote" placeholder="e.g. ${new Date().getFullYear() + 1} PTO, earned in November"></label>
      <label class="w" style="flex-direction:row;align-items:center;gap:8px;color:var(--ink)"><input type="checkbox" id="gNeg"> Take hours away instead (correction or payout)</label>
    </div>
    ${all ? `<h3 style="margin:14px 0 4px;font-size:18px">Who gets it</h3><div class="list">${P.map((p) => `<label class="pick"><input type="checkbox" name="gp" value="${esc(p.id)}"${lvlOf(p) === "other" && !p.email ? "" : " checked"}>${lvBadge(p)}<span class="grow">${esc(p.name)}<div class="mt">${fH(balance(p.id, type))} h left now</div></span></label>`).join("")}</div>` : `<p class="note">Now: ${fH(balance(pid, type))} h left.</p>`}
    <div class="btns" style="margin-top:12px"><button class="btn blue wide" data-grantsave="${all ? "*" : esc(pid)}">Save</button></div>`);
}
function saveGrant(target) {
  const type = $("#gType").value, n = r2($("#gHours").value) * ($("#gNeg").checked ? -1 : 1), date = $("#gDate").value || today(), note = $("#gNote").value.trim();
  if (!n) return toast("Type the hours");
  const ids = target === "*" ? [...document.querySelectorAll('input[name="gp"]:checked')].map((i) => i.value) : [target];
  if (!ids.length) return toast("Tick at least one person");
  ids.forEach((pid) => { const p = person(pid); put("grants", { id: uid("g"), pid, email: (p?.email || "").toLowerCase(), name: p?.name || "", type, hours: n, date, note, by: me.name, at: Date.now() }); });
  toast(`${n > 0 ? "Added" : "Took away"} ${fH(Math.abs(n))} h ${type === "pto" ? "PTO" : "sick"} for ${ids.length === 1 ? pname(ids[0]) : ids.length + " people"}`);
  closeSheet(); route();
}

/* =================== SETTINGS (manager) =================== */
function renderSettings(v) {
  const c = S.cfg;
  const ta = (id, arr, label, hint) => `<label class="w">${label}<textarea id="${id}" rows="${Math.max(4, arr.length + 1)}">${esc(arr.join("\n"))}</textarea><span class="note">${hint}</span></label>`;
  let h = `<div class="head"><a class="iconbtn" href="#/team" aria-label="Back" style="text-decoration:none">‹</a><span class="tape">Time settings</span></div>
    <div class="card"><div class="form">
      <label>Standard day (hours)<input id="cDay" type="number" inputmode="decimal" step="0.5" value="${c.day}"></label>
      <label>Overtime after (hours a week)<input id="cOt" type="number" inputmode="decimal" value="${c.otWeek}"></label>
      ${ta("cWork", c.workTypes, "Work types (for apprentice on-the-job hours)", "One per line. Match the categories on your apprenticeship hour report.")}
      ${ta("cGen", c.general, "General categories (time not on a job)", "One per line.")}
      ${ta("cTr", c.training, "Training and licensing", "One per line. Classes, continuing ed, safety, code updates.")}
    </div><div class="btns" style="margin-top:12px"><button class="btn blue" data-savecfg>Save settings</button></div>
    <p class="note">Renaming a category does not change entries already saved under the old name.</p></div>`;
  h += `<h2 class="sect">Managers</h2><div class="card"><p class="note" style="margin-top:0">Managers see everyone's time, fix entries, and add PTO and sick hours. Everyone else sees only their own.</p>
    ${demo ? crewList().map((p) => `<label class="pick"><input type="checkbox" data-mgrp="${esc(p.id)}"${S.managers.includes(p.id) ? " checked" : ""}>${lvBadge(p)}<span class="grow">${esc(p.name)}</span></label>`).join("")
      : S.staff.map((s) => `<label class="pick"><input type="checkbox" data-mgre="${esc(s.email.toLowerCase())}"${S.managers.includes(s.email.toLowerCase()) ? " checked" : ""}${s.email.toLowerCase() === me.email.toLowerCase() ? " disabled" : ""}><span class="grow">${esc(s.name || s.email)}<div class="mt">${esc(s.email)}${s.email.toLowerCase() === me.email.toLowerCase() ? " · you" : ""}</div></span></label>`).join("")}</div>`;
  v.innerHTML = h;
}
async function setManager(email, on) {
  if (on) { const { error } = await sb.from("time_managers").upsert({ email }); if (error) return toast("Could not save: " + error.message, 6000); S.managers.push(email); }
  else { const { error } = await sb.from("time_managers").delete().eq("email", email); if (error) return toast("Could not save: " + error.message, 6000); S.managers = S.managers.filter((x) => x !== email); }
  toast(on ? "Added as a manager" : "No longer a manager");
}

async function claimMgr() {
  const { data, error } = await sb.rpc("claim_time_manager");
  if (error) return toast(/function|schema cache/i.test(error.message) ? "Run the newest supabase/time.sql in Supabase first" : "Could not: " + error.message, 6000);
  const { data: m } = await sb.from("time_managers").select("email"); S.managers = (m || []).map((r) => r.email.toLowerCase());
  me.mgr = S.managers.includes(me.email);
  toast(me.mgr ? "You are the manager. Team and PTO & sick are on the bottom bar." : "Someone else is already the manager", 5000);
  route();
}

/* =================== EXCEL =================== */
function loadScript(src) { return new Promise((ok, no) => { const el = document.createElement("script"); el.src = src; el.onload = ok; el.onerror = no; document.head.appendChild(el); }); }
async function xl() { if (!window.ExcelJS) await loadScript("https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js"); return new ExcelJS.Workbook(); }
function sheetOf(wb, name, cols, rows, opts = {}) {
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1, xSplit: opts.xSplit || 0 }] });
  ws.columns = cols.map(([header, width, key]) => ({ header, width, key }));
  const hr = ws.getRow(1); hr.font = { bold: true, color: { argb: "FFFFFFFF" } }; hr.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF16181B" } }; hr.alignment = { vertical: "middle", wrapText: true }; hr.height = 30;
  rows.forEach((r) => ws.addRow(r));
  if (opts.total) { const tr = ws.addRow(opts.total); tr.font = { bold: true }; tr.border = { top: { style: "thin" } }; }
  cols.forEach(([, , , fmt], i) => { if (fmt) ws.getColumn(i + 1).numFmt = fmt; });
  if (rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  return ws;
}
const H = "0.00";
function entryRows(E) { return E.slice().sort((a, b) => a.date.localeCompare(b.date) || pname(a.pid).localeCompare(pname(b.pid))).map((e) => [parseD(e.date), pname(e.pid), e.hours, KINDS[e.kind], e.kind === "job" ? entWhat(e) : "", e.kind === "job" ? e.cat : e.kind === "pto" || e.kind === "sick" ? "" : e.cat, e.start ? fmtT(e.start) : "", e.end ? fmtT(e.end) : "", e.brk || "", e.note || "", e.by || ""]); }
const ENTRY_COLS = [["Date", 12, "", "mm/dd/yyyy"], ["Person", 18], ["Hours", 8, "", H], ["Type", 10], ["Job", 30], ["Category / work type", 24], ["Start", 8], ["End", 8], ["Break (min)", 8], ["Note", 40], ["Entered by", 14]];
async function save(wb, name) {
  const buf = await wb.xlsx.writeBuffer(), blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] }) && matchMedia("(pointer:coarse)").matches) { try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === "AbortError") return; } }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
async function exportTeam() {
  toast("Building the Excel file…");
  let wb; try { wb = await xl(); } catch (e) { return toast("Could not load the Excel library"); }
  const [a, b] = teamRange(), E = teamEntries(), P = teamPeople(E), weeks = [...new Set(range(a, b).map(monday))], days = range(a, b);
  const label = UI.tv === "day" ? a : UI.tv === "week" ? `week of ${a}` : a.slice(0, 7);
  sheetOf(wb, "Summary", [["Person", 20], ["Level", 18], ["Total", 9, "", H], ["On jobs", 9, "", H], ["General", 9, "", H], ["Training", 9, "", H], ["PTO", 8, "", H], ["Sick", 8, "", H], ["Overtime", 10, "", H], ["PTO left", 9, "", H], ["Sick left", 9, "", H]],
    P.map((p) => { const L = E.filter((e) => e.pid === p.id), k = (x) => sum(L.filter((e) => e.kind === x)); return [p.name, person(p.id) ? lvlText(p) : "", sum(L), k("job"), k("general"), k("training"), k("pto"), k("sick"), r2(weeks.reduce((t, w) => t + otOf(p.id, w), 0)), balance(p.id, "pto"), balance(p.id, "sick")]; }),
    { total: ["Total", "", sum(E), ...["job", "general", "training", "pto", "sick"].map((x) => sum(E.filter((e) => e.kind === x))), r2(P.reduce((s, p) => s + weeks.reduce((t, w) => t + otOf(p.id, w), 0), 0))] });
  const ts = sheetOf(wb, "Timesheet", [["Person", 20], ...days.map((d) => [`${dayName(d)} ${parseD(d).getMonth() + 1}/${parseD(d).getDate()}`, 8, "", H]), ["Total", 9, "", H]],
    P.map((p) => { const r = days.map((d) => sum(E.filter((e) => e.pid === p.id && e.date === d)) || null); return [p.name, ...r, sum(E.filter((e) => e.pid === p.id))]; }), { xSplit: 1 });
  ts.getRow(1).alignment = { horizontal: "center", wrapText: true };
  sheetOf(wb, "Entries", ENTRY_COLS, entryRows(E));
  const byJob = {}; E.filter((e) => e.kind === "job").forEach((e) => { const n = entWhat(e); (byJob[n] ||= []).push(e); });
  sheetOf(wb, "By job", [["Job", 34], ["Hours", 9, "", H], ["People", 8], ...P.map((p) => [p.name, 9, "", H])],
    Object.entries(byJob).sort((x, y) => sum(y[1]) - sum(x[1])).map(([n, L]) => [n, sum(L), new Set(L.map((e) => e.pid)).size, ...P.map((p) => sum(L.filter((e) => e.pid === p.id)) || null)]), { total: ["Total", sum(E.filter((e) => e.kind === "job"))] });
  const byCat = {}; E.forEach((e) => { const k = KINDS[e.kind] + "|" + (e.kind === "job" ? e.cat || "(not set)" : e.kind === "pto" || e.kind === "sick" ? "" : e.cat || "(other)"); (byCat[k] ||= []).push(e); });
  sheetOf(wb, "By category", [["Type", 12], ["Category / work type", 28], ["Hours", 9, "", H], ["People", 8]], Object.entries(byCat).sort().map(([k, L]) => [...k.split("|"), sum(L), new Set(L.map((e) => e.pid)).size]), { total: ["Total", "", sum(E)] });
  sheetOf(wb, "PTO and sick", [["Person", 20], ["PTO added", 11, "", H], ["PTO used", 10, "", H], ["PTO left", 10, "", H], ["Sick added", 11, "", H], ["Sick used", 10, "", H], ["Sick left", 10, "", H]],
    crewList().map((p) => [p.name, sum(grantsOf(p.id, "pto")), sum(usedOf(p.id, "pto")), balance(p.id, "pto"), sum(grantsOf(p.id, "sick")), sum(usedOf(p.id, "sick")), balance(p.id, "sick")]));
  await save(wb, `Standard Electric time ${label}.xlsx`);
}
async function exportLog(pid) {
  toast("Building the Excel file…");
  let wb; try { wb = await xl(); } catch (e) { return toast("Could not load the Excel library"); }
  const [a, b, label] = logPeriod(), p = person(pid);
  const E = S.ent.filter((e) => e.pid === pid && e.date >= a && e.date <= b && (e.kind === "job" || e.kind === "training"));
  const months = [...new Set(E.map((e) => e.date.slice(0, 7)))].sort();
  const cats = [...new Set([...S.cfg.workTypes, ...E.filter((e) => e.kind === "job").map((e) => e.cat || "(not set)")])];
  const trs = [...new Set(E.filter((e) => e.kind === "training").map((e) => e.cat || "(other)"))];
  const ws = sheetOf(wb, "Hours by month", [["Month", 14], ...cats.map((c) => [c, 12, "", H]), ["On-job total", 12, "", H], ...trs.map((c) => [c, 12, "", H]), ["Training total", 12, "", H]],
    months.map((m) => { const M = E.filter((e) => e.date.startsWith(m)), J = M.filter((e) => e.kind === "job"), T = M.filter((e) => e.kind === "training");
      return [monthName(m + "-01"), ...cats.map((c) => sum(J.filter((e) => (e.cat || "(not set)") === c)) || null), sum(J), ...trs.map((c) => sum(T.filter((e) => (e.cat || "(other)") === c)) || null), sum(T)]; }),
    { xSplit: 1, total: ["Total", ...cats.map((c) => sum(E.filter((e) => e.kind === "job" && (e.cat || "(not set)") === c))), sum(E.filter((e) => e.kind === "job")), ...trs.map((c) => sum(E.filter((e) => e.kind === "training" && (e.cat || "(other)") === c))), sum(E.filter((e) => e.kind === "training"))] });
  ws.getRow(1).alignment = { horizontal: "center", wrapText: true }; ws.getRow(1).height = 44;
  ws.insertRow(1, [`${p ? p.name : me.name} · ${p ? lvlText(p) : ""} · ${label}`]); ws.getRow(1).font = { bold: true, size: 13 }; ws.views = [{ state: "frozen", ySplit: 2, xSplit: 1 }]; ws.autoFilter = undefined;
  sheetOf(wb, "Entries", ENTRY_COLS, entryRows(E));
  await save(wb, `${(p ? p.name : me.name).replace(/[^\w ]/g, "")} hours ${label}.xlsx`);
}

/* =================== events =================== */
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-act],[data-fday],[data-fhrs],[data-fmode],[data-fjob],[data-fkind],[data-fcat],[data-fsave],[data-fdel],[data-ent],[data-copyday],[data-hist],[data-ly],[data-xlog],[data-tv],[data-td],[data-cell],[data-addfor],[data-xteam],[data-ftj],[data-grant],[data-grantall],[data-gtype],[data-gq],[data-grantsave],[data-grantdel],[data-savecfg],[data-claim]");
  if (!t) return;
  const d = t.dataset;
  if (d.act === "close") { closeEditSheet(); return closeSheet(); }
  if (d.fday && t.tagName !== "LABEL") { readForm(); if (t.classList.contains("miss")) { UI.f = newForm(d.fday); route(); return $("#ef")?.scrollIntoView({ behavior: "smooth", block: "start" }); } UI.f.date = d.fday; if (!UI.f.id) { const nf = newForm(d.fday); Object.assign(UI.f, { hours: nf.hours }); if (!UI.f.jobId && nf.jobId) Object.assign(UI.f, { kind: nf.kind, jobId: nf.jobId, cat: nf.cat }); } return rerenderForm(); }
  if (d.fhrs) { readForm(); UI.f.hours = +d.fhrs; return rerenderForm(); }
  if (d.fmode) { readForm(); UI.f.mode = d.fmode; return rerenderForm(); }
  if (d.fjob) { readForm(); Object.assign(UI.f, { kind: "job", jobId: d.fjob, cat: UI.f.kind === "job" && UI.f.cat ? UI.f.cat : lastWorkType(d.fjob) }); return rerenderForm(); }
  if (d.fkind) { readForm(); if (UI.f.kind !== d.fkind) Object.assign(UI.f, { kind: d.fkind, cat: "" }); return rerenderForm(); }
  if (d.fcat) { readForm(); UI.f.cat = UI.f.cat === d.fcat && UI.f.kind === "job" ? "" : d.fcat; return rerenderForm(); }
  if (d.fsave !== undefined) return saveForm();
  if (d.fdel) { if (!t.dataset.sure) { t.dataset.sure = 1; t.textContent = "Tap again to delete"; return; } drop("ent", d.fdel); toast("Deleted"); closeEditSheet(); $("#sheet").hidden = true; return route(); }
  if (d.ent) return editSheet(d.ent);
  if (d.copyday !== undefined) return copyLastDay();
  if (d.hist) { const [pid, type] = d.hist.split("|"); return histSheet(pid, type); }
  if (d.ly) { UI.ly = d.ly; return route(); }
  if (d.xlog) return exportLog(d.xlog);
  if (d.tv) { UI.tv = d.tv; return route(); }
  if (d.td) { UI.td = d.td; return route(); }
  if (d.cell) { const [pid, a, b] = d.cell.split("|"); return a === b && !S.ent.some((x) => x.pid === pid && x.date === a) ? editSheet("", pid, a) : cellSheet(pid, a, b); }
  if (d.addfor !== undefined) { const [pid, day] = d.addfor.split("|"); return editSheet("", pid || crewList()[0]?.id, day || today()); }
  if (d.xteam !== undefined) return exportTeam();
  if (d.ftj) { e.preventDefault(); UI.tj = d.ftj; return route(); }
  if (d.grant) { const [pid, type] = d.grant.split("|"); return grantSheet(pid, type, false); }
  if (d.grantall !== undefined) return grantSheet("", "pto", true);
  if (d.gtype) { $("#gType").value = d.gtype; t.parentNode.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === t)); document.querySelectorAll('input[name="gp"]').forEach((i) => { const m = i.closest(".pick").querySelector(".mt"); if (m) m.textContent = fH(balance(i.value, d.gtype)) + " h left now"; }); return; }
  if (d.gq) { $("#gHours").value = d.gq; return; }
  if (d.grantsave) return saveGrant(d.grantsave);
  if (d.grantdel) { if (!t.dataset.sure) { t.dataset.sure = 1; t.textContent = "tap again to remove"; return; } const g = S.grants.find((x) => x.id === d.grantdel); drop("grants", d.grantdel); toast("Removed"); return histSheet(g.pid, g.type); }
  if (d.claim !== undefined) return claimMgr();
  if (d.savecfg !== undefined) {
    const lines = (id) => [...new Set($(id).value.split("\n").map((s) => s.trim()).filter(Boolean))];
    S.cfg = { ...S.cfg, day: +$("#cDay").value || 10, otWeek: +$("#cOt").value || 40, workTypes: lines("#cWork"), general: lines("#cGen"), training: lines("#cTr") };
    saveCfg(); toast("Settings saved"); return;
  }
});
document.addEventListener("input", (e) => {
  const id = e.target.id;
  if (["fHours", "fStart", "fEnd", "fBrk"].includes(id) && UI.f) { readForm(); const b = fq("[data-fsave]"); if (b) b.innerHTML = saveLabel(UI.f); if (fq("#fSeH")) fq("#fSeH").textContent = fH(seHours(UI.f)); if (id === "fHours") e.target.closest(".hrsrow").querySelectorAll("[data-fhrs]").forEach((c) => c.classList.toggle("on", +c.dataset.fhrs === +UI.f.hours)); }
});
document.addEventListener("change", (e) => {
  const id = e.target.id;
  if (id === "fDate" && e.target.value) { readForm(); UI.f.date = e.target.value; return rerenderForm(); }
  if (id === "fOtherJob" && e.target.value) { readForm(); Object.assign(UI.f, { kind: "job", jobId: e.target.value, cat: lastWorkType(e.target.value) }); return rerenderForm(); }
  if (id === "fWho") { readForm(); UI.fo.pid = UI.f.pid; return rerenderForm(); }
  if (id === "ftP") { UI.tp = e.target.value; return route(); }
  if (id === "ftJ") { UI.tj = e.target.value; return route(); }
  if (id === "ftK") { UI.tk = e.target.value; return route(); }
  if (id === "logWho") { UI.lp = e.target.value; return route(); }
  if (id === "demoAs") { me.pid = e.target.value; me.name = pname(me.pid); me.mgr = S.managers.includes(me.pid); $("#who").textContent = "Demo: " + me.name; UI.f = null; UI.lp = ""; route(); return; }
  if (e.target.dataset.mgrp) { const pid = e.target.dataset.mgrp; S.managers = e.target.checked ? [...new Set([...S.managers, pid])] : S.managers.filter((x) => x !== pid); saveDemo(); return toast("Saved"); }
  if (e.target.dataset.mgre) return setManager(e.target.dataset.mgre, e.target.checked);
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#sheet").hidden) { closeEditSheet(); closeSheet(); } });

/* =================== sign-in and loading =================== */
function signInView(msg) {
  $("#tabs").hidden = true;
  $("#view").innerHTML = `<div class="head"><span class="tape">Sign in</span></div><div class="card"><form id="si" class="form">
    <label class="w">Email<input id="siE" type="email" autocomplete="username" required></label>
    <label class="w">Password<input id="siP" type="password" autocomplete="current-password" required></label>
    <div class="w btns"><button class="btn blue" type="submit">Sign in</button><a class="btn alt" href="../inventory.html">Other ways to sign in</a></div>
    <p class="note w" id="siM">${esc(msg || "Same sign-in as Shop inventory.")}</p></form></div>`;
  $("#si").addEventListener("submit", async (e) => {
    e.preventDefault(); $("#siM").textContent = "Signing in…";
    const { error } = await sb.auth.signInWithPassword({ email: $("#siE").value.trim(), password: $("#siP").value });
    if (error) { $("#siM").textContent = error.message; return; }
    location.reload();
  });
}
const isMiss = (e) => /PGRST205|42P01|does not exist|schema cache/i.test((e.message || "") + (e.code || ""));
async function pull() {
  const get = async (t, opt) => { const { data, error } = await sb.from(t).select("id,data"); if (error) { if (opt && isMiss(error)) return []; throw error; } return data.map((r) => r.data); };
  S.people = await get("people");
  S.jobs = await get("jobs", true);
  try { const { data, error } = await sb.from("crew_assign").select("id,data").gte("data->>date", addDays(today(), -100)); if (!error) S.asg = data.map((r) => r.data); } catch (e) {}
  try { S.ent = await get("time_entries"); S.grants = await get("pto_grants"); const { data, error } = await sb.from("time_managers").select("email"); if (error) throw error; S.managers = data.map((r) => r.email.toLowerCase()); missing = false; }
  catch (e) { if (!isMiss(e)) throw e; missing = true; S.ent = []; S.grants = []; S.managers = []; }
  const { data: m } = await sb.from("meta").select("id,data").eq("id", "time").maybeSingle();
  S.cfg = { ...CFG0, ...(m?.data || {}) };
  const { data: st } = await sb.from("staff").select("email,name"); S.staff = (st || []).sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
}
function live() {
  const map = { people: "people", jobs: "jobs", crew_assign: "asg", time_entries: "ent", pto_grants: "grants" };
  sb.channel("time").on("postgres_changes", { event: "*", schema: "public" }, (p) => {
    if (p.table === "meta") { if (p.new?.id === "time") { S.cfg = { ...CFG0, ...p.new.data }; refresh(); } return; }
    const k = map[p.table]; if (!k) return;
    if (p.eventType === "DELETE") S[k] = S[k].filter((x) => x.id !== p.old.id);
    else { const o = p.new.data, i = S[k].findIndex((x) => x.id === o.id); if (i < 0) S[k].push(o); else S[k][i] = o; }
    refresh();
  }).subscribe();
}
let refT;
function refresh() { clearTimeout(refT); refT = setTimeout(() => { if (!$("#sheet").hidden) { dirty = true; return; } const a = document.activeElement; if (a && a.matches("input,textarea,select")) { dirty = true; return; } readForm(); route(); }, 250); }

async function boot() {
  const fade = $("#fade"); requestAnimationFrame(() => requestAnimationFrame(() => (fade.style.opacity = 0)));
  addEventListener("pageshow", (e) => { if (e.persisted) fade.style.opacity = 0; });
  let cfg = null;
  try { const r = await fetch("/api/config"); if (r.ok) cfg = await r.json(); } catch (e) {}
  if (!cfg) return startDemo();
  try { if (!window.supabase) await loadScript("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/dist/umd/supabase.js"); }
  catch (e) { $("#banner").innerHTML = `<div class="banner">Could not load the database library. Check the connection and reload.</div>`; return; }
  sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { experimental: { passkey: true } } });
  const { data } = await sb.auth.getSession();
  if (!data.session) return signInView();
  me.email = (data.session.user.email || "").toLowerCase();
  const { data: ok } = await sb.rpc("is_staff");
  if (!ok) { await sb.auth.signOut({ scope: "local" }); return signInView(me.email + " is not on the staff list. Ask the office to add it in Supabase."); }
  $("#view").innerHTML = `<div class="empty">Loading…</div>`;
  try { await pull(); } catch (e) { $("#view").innerHTML = `<div class="empty">Could not load from the database: ${esc(e.message || e)}</div>`; return; }
  me.name = ((S.staff.find((s) => s.email.toLowerCase() === me.email) || {}).name || "").trim() || me.email.split("@")[0];
  const p = S.people.find((x) => !x.gone && ((x.email && x.email.toLowerCase() === me.email) || x.name.toLowerCase() === me.name.toLowerCase()));
  me.pid = p?.id || ""; if (p) me.name = p.name;
  me.mgr = S.managers.includes(me.email);
  $("#who").textContent = me.name;
  route(); live();
  document.addEventListener("visibilitychange", async () => { if (document.visibilityState === "visible") { try { await pull(); me.mgr = S.managers.includes(me.email); refresh(); } catch (e) {} } });
}

/* ---------- demo data (only when there is no database) ---------- */
function startDemo() {
  demo = true;
  try { const s = JSON.parse(localStorage.getItem(LS) || "null"); if (s && s.people && s.ent) S = { ...S, ...s, cfg: { ...CFG0, ...(s.cfg || {}) } }; } catch (e) {}
  if (!S.people.length) S = demoData();
  const as = new URLSearchParams(location.search).get("as");
  me.pid = as && person(as) ? as : "p1"; me.name = pname(me.pid); me.mgr = S.managers.includes(me.pid);
  $("#who").textContent = "Demo: " + me.name;
  route();
}
function demoData() {
  const P = [["Dave", "master"], ["Mike", "journeyman"], ["Luis", "journeyman"], ["Tanner", "journeyman"], ["Jack", "apprentice", 3], ["Cody", "apprentice", 2], ["Ben", "apprentice", 1], ["Kyle", "apprentice", 4], ["Rachel", "other"]]
    .map(([name, level, year], i) => ({ id: "p" + (i + 1), name, level, year: year || 0 }));
  const t = today(), wk = monday(t);
  const J = [
    { id: "j1", name: "Hansen basement finish", status: "In progress", wt: "Residential" },
    { id: "j2", name: "Bridger Dental tenant improvement", status: "Awarded", wt: "Commercial" },
    { id: "j3", name: "Four Corners shop service upgrade", status: "In progress", wt: "Industrial" },
    { id: "j4", name: "Story Mill duplex", status: "Quoted", wt: "Residential" },
    { id: "j5", name: "Gallatin Valley Mall lighting retrofit", status: "Complete", wt: "Commercial" },
  ];
  const crewJob = { p2: "j1", p5: "j1", p3: "j2", p6: "j2", p7: "j2", p4: "j3", p8: "j3", p1: "j2" };
  const ent = [], asg = [];
  let seed = 7; const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  const add = (pid, date, hours, kind, x = {}) => ent.push({ id: uid("t"), pid, name: P.find((p) => p.id === pid).name, email: "", date, hours, kind, jobId: "", job: "", cat: "", note: "", start: "", end: "", brk: 0, by: P.find((p) => p.id === pid).name, at: Date.now(), ...x });
  // ten weeks of history up to yesterday, plus today for a few people
  for (let d = addDays(wk, -63); d <= t; d = addDays(d, 1)) {
    if (isWeekend(d)) continue;
    const old = d < addDays(wk, -21);
    P.forEach((p) => {
      if (p.id === "p9") { add(p.id, d, 8, "general", { cat: "Office" }); return; }
      const jid = old ? (["j5", "j1", "j3"][(p.id.charCodeAt(1) + parseD(d).getDate()) % 3]) : crewJob[p.id];
      if (d >= wk) asg.push({ id: uid("a"), date: d, pid: p.id, jobId: jid, hours: 8 });
      if (d === t && !["p2", "p5", "p9"].includes(p.id)) return;          // most people log at the end of the day
      if (d === addDays(wk, 1) && p.id === "p7") return;                    // Ben forgot Tuesday
      const r = rnd();
      if (p.id === "p8" && d === addDays(wk, 2)) { add(p.id, d, 8, "pto", { note: "Elk hunting" }); return; }
      if (p.id === "p6" && d === addDays(wk, -10)) { add(p.id, d, 8, "sick", { note: "Flu" }); return; }
      if (p.id === "p3" && d >= addDays(wk, -21) && d <= addDays(wk, -19)) { add(p.id, d, 8, "pto", { note: "Family trip" }); return; }
      const wt = J.find((j) => j.id === jid).wt;
      if (p.level === "apprentice" && parseD(d).getDay() === 4 && d < wk) { add(p.id, d, 6, "job", { jobId: jid, job: J.find((j) => j.id === jid).name, cat: wt }); add(p.id, d, 4, "training", { cat: "Apprenticeship class", note: "MT JATC evening class" }); return; }
      const hrs = r < 0.15 ? 10 : r < 0.25 ? 9 : 8;
      if (p.id === "p1" && r < 0.3) { add(p.id, d, 5, "job", { jobId: jid, job: J.find((j) => j.id === jid).name, cat: wt }); add(p.id, d, 3, "general", { cat: "Estimating", note: "Story Mill takeoff" }); return; }
      if (r > 0.92) { add(p.id, d, hrs - 1, "job", { jobId: jid, job: J.find((j) => j.id === jid).name, cat: wt }); add(p.id, d, 1, "general", { cat: "Supply run", note: "CED pickup" }); return; }
      add(p.id, d, hrs, "job", { jobId: jid, job: J.find((j) => j.id === jid).name, cat: wt, start: r < 0.5 ? "07:00" : "", end: r < 0.5 ? (hrs === 8 ? "15:30" : hrs === 9 ? "16:30" : "17:30") : "", brk: r < 0.5 ? 30 : 0, note: r > 0.8 ? ["Rough-in", "Pulled wire", "Trim out", "Panel swap", "Conduit runs"][Math.floor(r * 50) % 5] : "" });
    });
  }
  add("p1", addDays(wk, -30), 8, "training", { cat: "Code update", note: "2023 NEC changes, 8 CE hours" });
  add("p2", addDays(wk, -30), 8, "training", { cat: "Code update", note: "2023 NEC changes, 8 CE hours" });
  const g = []; const yr0 = t.slice(0, 4) + "-01-02";
  P.forEach((p) => {
    const pto = p.level === "master" ? 120 : p.level === "journeyman" ? 80 : 40;
    g.push({ id: uid("g"), pid: p.id, name: p.name, type: "pto", hours: pto, date: yr0, note: "Yearly PTO", by: "Dave", at: Date.now() });
    g.push({ id: uid("g"), pid: p.id, name: p.name, type: "sick", hours: 40, date: yr0, note: "Yearly sick hours", by: "Dave", at: Date.now() });
  });
  // pre-history PTO use so balances look lived-in
  [["p2", 24], ["p4", 40], ["p5", 16], ["p1", 32], ["p6", 8]].forEach(([pid, n]) => add(pid, t.slice(0, 4) + "-07-0" + (2 + (n % 5)), n > 8 ? 8 : n, "pto", { note: "Summer" }) && null);
  return { people: P, jobs: J, asg, ent, grants: g, cfg: { ...CFG0 }, managers: ["p1", "p9"], staff: [] };
}

boot();
