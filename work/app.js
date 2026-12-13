/* Jobs and crew (business suite): Schedule, Jobs, Crew and Tools.
   Plain ES2020, no build step. Shares the inventory app's Supabase tables and sign-in:
     people       employees (the inventory "Who" list), now with level, apprentice year, phone
     jobs         saved jobs from the inventory app, now with phone, dates, lead, site notes, on-site materials
     items        tools (checked out to a job) and materials (sent to a job)
     log          activity log, same rows the inventory app writes
     meta/crew    crew rules: apprentice ratio, which years need a journeyman, hours per day
     crew_assign  NEW (supabase/crew.sql): one row per person, per job, per day
   Without /api/config (opening the file locally) it runs on made-up demo data kept in this browser. */

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const enc = encodeURIComponent;

/* ---------- dates (local calendar days as YYYY-MM-DD) ---------- */
const ymd = (d) => { const x = new Date(d); return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0"); };
const parseD = (s) => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseD(s); d.setDate(d.getDate() + n); return ymd(d); };
const monday = (s) => { const d = parseD(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(d); };
const today = () => ymd(new Date());
const dayName = (s, len = "short") => parseD(s).toLocaleDateString(undefined, { weekday: len });
const dayLong = (s) => parseD(s).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
const dayShort = (s) => parseD(s).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const addMonths = (s, n) => { const d = parseD(s); return ymd(new Date(d.getFullYear(), d.getMonth() + n, 1)); };
const isWeekend = (s) => { const g = parseD(s).getDay(); return g === 0 || g === 6; };

/* ---------- people ---------- */
const LEVELS = [["master", "Master electrician"], ["journeyman", "Journeyman"], ["apprentice", "Apprentice"], ["other", "Helper or office"]];
const YEARS = [[1, "1st year"], [2, "2nd year"], [3, "3rd year"], [4, "4th year +"]];
const lvlOf = (p) => (p && p.level) || "other";
const badge = (p) => { const l = lvlOf(p); return l === "master" ? ["M", "m"] : l === "journeyman" ? ["J", "j"] : l === "apprentice" ? ["A" + (p.year || 1), "a"] : ["H", "o"]; };
const lvBadge = (p) => { const [t, c] = badge(p); return `<span class="lv ${c}" title="${esc(lvlText(p))}">${t}</span>`; };
const lvlText = (p) => { const l = lvlOf(p); if (l === "apprentice") return "Apprentice, " + (YEARS.find((y) => y[0] === +(p.year || 1)) || YEARS[0])[1]; return (LEVELS.find((x) => x[0] === l) || LEVELS[3])[1]; };
const isSup = (p) => ["master", "journeyman"].includes(lvlOf(p));
const needsSup = (p) => lvlOf(p) === "apprentice" && S.cfg.supYears.includes(+(p.year || 1));
const lvlRank = (p) => ({ master: 0, journeyman: 1, apprentice: 2, other: 3 }[lvlOf(p)] ?? 3) * 10 - (+p.year || 0);
const crewList = () => S.people.filter((p) => !p.gone).sort((a, b) => lvlRank(a) - lvlRank(b) || a.name.localeCompare(b.name));
const person = (id) => S.people.find((p) => p.id === id);
const pname = (id) => (person(id) || {}).name || "Someone";

/* ---------- jobs ---------- */
const JST = ["Budgeting", "Quoted", "Awarded", "In progress", "On hold", "Complete", "Lost"];
const JCOL = { Budgeting: "", Quoted: "blue", Awarded: "green", "In progress": "green", "On hold": "amber", Complete: "", Lost: "red" };
const WORKING = ["Awarded", "In progress"];
const jobById = (id) => S.jobs.find((j) => j.id === id);
const PALETTE = ["#1d5bbf", "#cf2a1f", "#1d7a3a", "#b7791f", "#7b3fb5", "#0f7f86", "#c2417a", "#4a5560", "#8a6d1f", "#2f6f4f"];
function jobColor(id) { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; }
// Standard workdays (Mon-Thu by default). Friday, and Saturday if turned on, show on the schedule as optional days.
const isWorkday = (d) => S.cfg.std.includes(parseD(d).getDay());
// n-th workday counting the start as day 1 (weekends skipped, and Saturday too unless it is turned on)
function addWorkdays(start, n) { let d = start, k = isWorkday(d) ? 1 : 0; while (k < n) { d = addDays(d, 1); if (isWorkday(d)) k++; } return d; }
// Finish date: the one typed in, else start plus the estimated duration in workdays
const jobEnd = (j) => j.end || (j.start && +j.days > 0 ? addWorkdays(j.start, +j.days) : "");
const onSchedule = (j, d) => WORKING.includes(j.status) && (!j.start || j.start <= d) && (!jobEnd(j) || jobEnd(j) >= d);

/* ---------- tools and materials ---------- */
const isTool = (x) => x.kind === "tool" || x.cat === "Tools";
const toolJob = (x) => { const o = x.out; if (!o) return null; if (o.jobId) return jobById(o.jobId) || null; if (o.job) return S.jobs.find((j) => j.name.toLowerCase() === String(o.job).toLowerCase()) || null; return null; };
const toolsAt = (j) => S.items.filter((x) => isTool(x) && toolJob(x)?.id === j.id);
const fmtQ = (n) => (Math.round(n * 100) / 100).toLocaleString();

/* ---------- state and storage ---------- */
const CFG0 = { id: "crew", ratio: 1, supYears: [1, 2, 3, 4], hours: 10, std: [1, 2, 3, 4], saturday: false };
// Rules saved before the Mon-Thu week existed had an 8 hour day and no workday list: move them to the new standard.
const cfgFrom = (o) => { const c = { ...CFG0, ...(o || {}) }; if (!Array.isArray(o?.std)) { c.std = [...CFG0.std]; c.hours = CFG0.hours; } return c; };
let S = { people: [], jobs: [], items: [], asg: [], cfg: { ...CFG0 }, locs: [] };
let sb = null, me = { email: "", name: "", pid: "" }, demo = false, asgMissing = false, jobsMissing = false;
const TBL = { people: "people", jobs: "jobs", items: "items", asg: "crew_assign" };
const LS = "se.work.demo.v1";

function saveDemo() { if (demo) try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) {} }
function put(key, obj) {
  const arr = S[key], i = arr.findIndex((x) => x.id === obj.id);
  if (i < 0) arr.push(obj); else arr[i] = obj;
  if (demo) { saveDemo(); return true; }
  if (key === "asg" && asgMissing) { toast("Not saved: run supabase/crew.sql in Supabase first"); return false; }
  sb.from(TBL[key]).upsert({ id: obj.id, data: JSON.parse(JSON.stringify(obj)), updated_at: new Date().toISOString() })
    .then(({ error }) => { if (error) toast("Could not save: " + error.message, 6000); });
  return true;
}
function drop(key, id) {
  S[key] = S[key].filter((x) => x.id !== id);
  if (demo) { saveDemo(); return; }
  sb.from(TBL[key]).delete().eq("id", id).then(({ error }) => { if (error) toast("Could not delete: " + error.message, 6000); });
}
function saveCfg() {
  if (demo) { saveDemo(); return; }
  sb.from("meta").upsert({ id: "crew", data: { ...S.cfg, id: "crew" }, updated_at: new Date().toISOString() })
    .then(({ error }) => { if (error) toast("Could not save: " + error.message, 6000); });
}
function logMove(it, act, qty, job) {
  if (demo) return;
  const row = { id: uid("l"), ts: Date.now(), who: me.pid, itemId: it.id, item: it.name, act, qty, job: job || "", from: "" };
  sb.from("log").upsert({ id: row.id, data: row, updated_at: new Date().toISOString() }).then(() => {});
}

/* ---------- schedule math ---------- */
const asgOn = (d) => S.asg.filter((a) => a.date === d);
function dayInfo(d) {
  const A = asgOn(d), byP = {}, byJ = {};
  A.forEach((a) => { if (!person(a.pid) || person(a.pid).gone) return; (byP[a.pid] ||= []).push(a); if (a.jobId !== "off") (byJ[a.jobId] ||= []).push(a); });
  const flags = [], badP = new Set();
  Object.entries(byJ).forEach(([jid, as]) => {
    const crew = [...new Set(as.map((a) => a.pid))].map(person);
    const sup = crew.filter(isSup).length, app = crew.filter(needsSup);
    const jn = (jobById(jid) || {}).name || "a job";
    if (app.length && !sup) { flags.push({ jobId: jid, text: `<b>${app.map((p) => esc(p.name)).join(", ")}</b> on ${esc(jn)} with no journeyman` }); app.forEach((p) => badP.add(p.id)); }
    else if (app.length > sup * S.cfg.ratio) { flags.push({ jobId: jid, text: `${esc(jn)}: <b>${app.length} apprentices, ${sup} journeyman${sup > 1 ? "en" : ""}</b> (limit ${S.cfg.ratio} per journeyman)` }); app.forEach((p) => badP.add(p.id)); }
  });
  Object.entries(byP).forEach(([pid, as]) => {
    const jobs = as.filter((a) => a.jobId !== "off"), off = as.some((a) => a.jobId === "off");
    const hrs = jobs.reduce((s, a) => s + (+a.hours || S.cfg.hours), 0);
    if (jobs.length && off) { flags.push({ pid, amber: 1, text: `<b>${esc(pname(pid))}</b> is marked off but is on ${esc((jobById(jobs[0].jobId) || {}).name || "a job")}` }); badP.add(pid); }
    else if (jobs.length > 1 && hrs > S.cfg.hours) { flags.push({ pid, amber: 1, text: `<b>${esc(pname(pid))}</b> is booked ${hrs} hours on ${jobs.length} jobs` }); badP.add(pid); }
  });
  const free = crewList().filter((p) => !byP[p.id] && lvlOf(p) !== "other");
  return { A, byP, byJ, flags, badP, free };
}
const showSat = () => S.cfg.saturday || S.cfg.std.includes(6);
const weekDays = (start) => Array.from({ length: showSat() ? 6 : 5 }, (_, i) => addDays(start, i));
const stdDays = (start) => weekDays(start).filter(isWorkday);

/* ---------- ui helpers ---------- */
let toastT;
function toast(msg, ms = 2600) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), ms); }
function sheet(html) { $("#sheetBody").innerHTML = html; $("#sheet").hidden = false; }
function closeSheet() { $("#sheet").hidden = true; $("#sheetBody").innerHTML = ""; if (dirty) { dirty = false; route(); } }
let dirty = false;
const statusTag = (j) => `<span class="tag ${JCOL[j.status] || ""}">${esc(j.status)}</span>`;
const mapsDir = (a) => "https://www.google.com/maps/dir/?api=1&destination=" + enc(a);
const mapsOpen = (a) => "https://www.google.com/maps/search/?api=1&query=" + enc(a);
const mapsEmbed = (a) => "https://maps.google.com/maps?q=" + enc(a) + "&z=15&output=embed";
const telHref = (p) => "tel:" + String(p).replace(/[^\d+]/g, "");

/* ---------- router ---------- */
const UI = { bids: true, day: today(), view: matchMedia("(min-width:700px)").matches ? "week" : "day", jf: "Working", jq: "", tq: "" };
function route() {
  const h = location.hash.replace(/^#\/?/, "") || "schedule";
  const [page, arg, sub] = h.split("/");
  document.querySelectorAll("#tabs a").forEach((a) => a.classList.toggle("on", a.dataset.tab === (page === "job" || page === "dash" ? "jobs" : page)));
  document.body.classList.remove("widepage");
  const v = $("#view");
  if (page === "jobs") renderJobs(v);
  else if (page === "dash") renderDash(v);
  else if (page === "job" && sub === "perf") renderJobPerf(v, decodeURIComponent(arg || ""));
  else if (page === "job") renderJob(v, decodeURIComponent(arg || ""));
  else if (page === "crew") renderCrew(v);
  else if (page === "tools") renderTools(v);
  else renderSchedule(v);
  banners();
}
addEventListener("hashchange", () => { route(); scrollTo(0, 0); });
function banners() {
  const b = [];
  if (demo) b.push("<b>Demo data.</b> Not connected to the company database, so these people and jobs are made up and changes stay in this browser.");
  if (asgMissing) b.push("<b>Scheduling needs one database step.</b> In Supabase, open <b>SQL Editor</b>, click <b>New query</b>, paste the file <b>supabase/crew.sql</b> from the repo, and click <b>Run</b>. Then reload this page.");
  if (jobsMissing) b.push("<b>Jobs need one database step.</b> In Supabase SQL Editor, run <b>supabase/jobs.sql</b> from the repo, then reload.");
  $("#banner").innerHTML = b.map((x) => `<div class="banner">${x}</div>`).join("");
}

/* =================== SCHEDULE =================== */
function renderSchedule(v) {
  const d = UI.day, wk = monday(d);
  let h = `<div class="head"><span class="tape">Scheduling</span><span class="sp"></span>
    <div class="seg" role="tablist"><button data-view="day" class="${UI.view === "day" ? "on" : ""}">Day</button><button data-view="week" class="${UI.view === "week" ? "on" : ""}">Week</button><button data-view="month" class="${UI.view === "month" ? "on" : ""}">Month</button><button data-view="plan" class="${UI.view === "plan" ? "on" : ""}">Plan</button></div></div>`;
  if (UI.view === "day") {
    h += `<div class="datebar"><button class="iconbtn" data-day="${addDays(d, -1)}" aria-label="Previous day">‹</button>
      <div class="d">${esc(dayLong(d))}<small>${d === today() ? "Today" : `<button class="chip" data-day="${today()}" style="min-height:26px;padding:1px 10px;font-size:13px">Back to today</button>`}</small></div>
      <button class="iconbtn" data-day="${addDays(d, 1)}" aria-label="Next day">›</button></div>`;
    if (!isWorkday(d)) h += `<div class="banner" style="margin:0 0 10px">${esc(dayName(d, "long"))} is not a standard workday (${esc(S.cfg.std.map((g) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][g]).join(", "))}). Book anyone working it here.</div>`;
    h += dayView(d);
  } else if (UI.view === "plan") {
    const w0 = monday(d), N = PLAN_WEEKS;
    h += `<div class="datebar"><button class="iconbtn" data-day="${addDays(w0, -28)}" aria-label="Earlier">‹</button>
      <div class="d">${esc(dayShort(w0))} to ${esc(dayShort(addDays(w0, N * 7 - 3)))}<small>${w0 === monday(today()) ? "Next " + N + " weeks" : `<button class="chip" data-day="${today()}" style="min-height:26px;padding:1px 10px;font-size:13px">Back to this week</button>`}</small></div>
      <button class="iconbtn" data-day="${addDays(w0, 28)}" aria-label="Later">›</button></div>`;
    h += planView(w0);
  } else if (UI.view === "month") {
    const m0 = d.slice(0, 8) + "01", prev = addMonths(m0, -1), next = addMonths(m0, 1), thisM = today().slice(0, 8) + "01";
    h += `<div class="datebar"><button class="iconbtn" data-day="${prev}" aria-label="Previous month">‹</button>
      <div class="d">${esc(parseD(m0).toLocaleDateString(undefined, { month: "long", year: "numeric" }))}<small>${m0 === thisM ? "This month" : `<button class="chip" data-day="${today()}" style="min-height:26px;padding:1px 10px;font-size:13px">Back to this month</button>`}</small></div>
      <button class="iconbtn" data-day="${next}" aria-label="Next month">›</button></div>`;
    h += monthView(m0);
  } else {
    h += `<div class="datebar"><button class="iconbtn" data-day="${addDays(wk, -7)}" aria-label="Previous week">‹</button>
      <div class="d">Week of ${esc(dayShort(wk))}<small>${wk === monday(today()) ? "This week" : `<button class="chip" data-day="${today()}" style="min-height:26px;padding:1px 10px;font-size:13px">Back to this week</button>`}</small></div>
      <button class="iconbtn" data-day="${addDays(wk, 7)}" aria-label="Next week">›</button></div>`;
    h += weekView(wk);
  }
  v.innerHTML = h;
  ensureLoaded(UI.view === "month" ? monday(d.slice(0, 8) + "01") : monday(d));
}

/* Plan: a Gantt chart of jobs over the coming weeks (start date plus estimated duration) and, under it,
   crew needed against crew available each week. Bids (Budgeting, Quoted) can be shown as striped bars. */
const PLAN_WEEKS = 12;
function planView(w0) {
  const N = PLAN_WEEKS, span = N * 7, endR = addDays(w0, span - 1);
  const weeks = Array.from({ length: N }, (_, i) => addDays(w0, i * 7));
  const BIDS = ["Budgeting", "Quoted"], shown = (j) => WORKING.includes(j.status) || j.status === "On hold" || (UI.bids && BIDS.includes(j.status));
  const open = S.jobs.filter((j) => !["Complete", "Lost"].includes(j.status));
  const L = open.filter((j) => shown(j) && j.start && j.start <= endR && (jobEnd(j) || j.start) >= w0).sort((a, b) => a.start.localeCompare(b.start) || a.name.localeCompare(b.name));
  const noStart = open.filter((j) => shown(j) && !j.start), noLen = L.filter((j) => !jobEnd(j)), noNeed = L.filter((j) => !(+j.need));
  const off = (d) => Math.max(0, Math.round((parseD(d) - parseD(w0)) / 864e5));
  const pct = (n) => (n / span * 100).toFixed(3) + "%";
  const t = today(), tOff = t >= w0 && t <= endR ? pct(off(t) + 0.5) : "";
  const field = crewList().filter((p) => lvlOf(p) !== "other");
  // per week: average per workday of crew needed (sum of each running job's crew size), available (field crew minus days off) and actually scheduled
  const cap = weeks.map((w) => {
    const days = stdDays(w); let need = 0, needAll = 0, avail = 0, booked = 0;
    days.forEach((d) => {
      S.jobs.forEach((j) => { if (!j.start || j.start > d || (jobEnd(j) || j.start) < d || ["Complete", "Lost"].includes(j.status)) return; const n = +j.need || 0; if (BIDS.includes(j.status)) { if (UI.bids) needAll += n; } else if (j.status !== "On hold") { need += n; needAll += n; } });
      const I = dayInfo(d); avail += field.length - field.filter((p) => I.byP[p.id]?.every((a) => a.jobId === "off")).length;
      booked += field.filter((p) => I.byP[p.id]?.some((a) => a.jobId !== "off")).length;
    });
    const k = days.length || 1; return { w, need: need / k, needAll: needAll / k, avail: avail / k, booked: booked / k };
  });
  const r1 = (x) => (Math.round(x * 10) / 10).toLocaleString();
  const max = Math.max(1, ...cap.map((c) => Math.max(c.needAll, c.avail)));
  const head = `<div class="gh"><div class="gn"></div><div class="gt">${weeks.map((w) => `<div class="${w === monday(t) ? "now" : ""}">${esc(dayShort(w))}</div>`).join("")}</div></div>`;
  let h = `<div class="btns" style="margin:-2px 0 10px;align-items:center"><label class="chip" style="cursor:pointer"><input type="checkbox" id="planBids"${UI.bids ? " checked" : ""}> Include bids (Budgeting, Quoted)</label></div>
    <div class="gantt" style="--n:${N}">${head}
    ${L.map((j) => { const s0 = j.start < w0 ? w0 : j.start, e = jobEnd(j), e0 = !e ? s0 : e > endR ? endR : e, bid = BIDS.includes(j.status);
      const left = pct(off(s0)), width = e ? pct(off(e0) - off(s0) + 1) : "6px";
      const label = (+j.need ? j.need + " crew" : "crew ?") + (e ? "" : " · no duration");
      return `<a class="gr" href="#/job/${enc(j.id)}"><div class="gn"><span class="nm">${esc(j.name)}</span><span class="mt">${esc(j.status)}${e ? " · " + esc(dayShort(j.start)) + " to " + esc(dayShort(e)) : ""}</span></div>
        <div class="gt">${tOff ? `<i class="tl" style="left:${tOff}"></i>` : ""}<span class="bar${bid ? " bid" : ""}${j.status === "On hold" ? " hold" : ""}${e ? "" : " open"}" style="--c:${jobColor(j.id)};left:${left};width:${width}" title="${esc(j.name)}">${j.start < w0 ? "‹ " : ""}${esc(label)}${e && e > endR ? " ›" : ""}</span></div></a>`; }).join("") || `<div class="empty">No jobs with a start date in these weeks. Give jobs a start date and an estimated duration on the Jobs tab.</div>`}
    <div class="gsep">Crew per day, average for the week</div>
    <div class="gr cap"><div class="gn"><span class="nm">Needed</span><span class="mt">sum of crew sizes</span></div><div class="gt cols">${cap.map((c) => `<div class="${c.needAll > c.avail + 0.05 ? "over" : ""}">${r1(UI.bids ? c.needAll : c.need)}${UI.bids && c.needAll - c.need > 0.05 ? `<small>${r1(c.need)} firm</small>` : ""}</div>`).join("")}</div></div>
    <div class="gr cap"><div class="gn"><span class="nm">Available</span><span class="mt">field crew minus days off</span></div><div class="gt cols">${cap.map((c) => `<div>${r1(c.avail)}</div>`).join("")}</div></div>
    <div class="gr cap"><div class="gn"><span class="nm">Scheduled</span><span class="mt">already on the schedule</span></div><div class="gt cols">${cap.map((c) => `<div class="mut">${c.booked ? r1(c.booked) : "–"}</div>`).join("")}</div></div>
    <div class="gr cap chart"><div class="gn"><span class="nm">Load</span><span class="mt"><i class="k need"></i>needed <i class="k avail"></i>available</span></div><div class="gt cols">${cap.map((c) => { const n = UI.bids ? c.needAll : c.need; return `<div><span class="cb need${n > c.avail + 0.05 ? " over" : ""}" style="height:${(n / max * 100).toFixed(1)}%"></span><span class="cb avail" style="height:${(c.avail / max * 100).toFixed(1)}%"></span></div>`; }).join("")}</div></div>
    </div>`;
  const short = cap.filter((c) => (UI.bids ? c.needAll : c.need) > c.avail + 0.05);
  h += short.length ? `<div class="flag">⚠ <span>Short of crew in <b>${short.length} week${short.length > 1 ? "s" : ""}</b>: ${short.map((c) => `${esc(dayShort(c.w))} (need ${r1(UI.bids ? c.needAll : c.need)}, have ${r1(c.avail)})`).join(", ")}${UI.bids ? ". This counts bids as if they were won." : "."}</span></div>`
    : L.length ? `<div class="ok">✓ Enough crew for every week shown${UI.bids ? ", even if the bids are won" : ""}.</div>` : "";
  const notes = [];
  if (noNeed.length) notes.push(`${noNeed.length} job${noNeed.length > 1 ? "s have" : " has"} no crew size, so ${noNeed.length > 1 ? "they count" : "it counts"} as 0: ${noNeed.map((j) => `<a href="#/job/${enc(j.id)}">${esc(j.name)}</a>`).join(", ")}.`);
  if (noLen.length) notes.push(`${noLen.length} job${noLen.length > 1 ? "s have" : " has"} a start but no duration or finish: ${noLen.map((j) => `<a href="#/job/${enc(j.id)}">${esc(j.name)}</a>`).join(", ")}.`);
  if (noStart.length) notes.push(`Not on the chart (no start date): ${noStart.map((j) => `<a href="#/job/${enc(j.id)}">${esc(j.name)}</a>`).join(", ")}.`);
  h += notes.map((n) => `<p class="note">${n}</p>`).join("") + `<p class="note">Bars run from the start date for the estimated workdays (or to the finish date). Striped bars are bids. Set start, duration and crew size with Edit on each job.</p>`;
  return h;
}

/* Month: a calendar of weekdays. Each day shows how many are booked, each job as a coloured bar
   with its headcount, and a warning when that day has a problem. Tap a day to open it. */
function monthView(m0) {
  const first = monday(m0), last = addDays(addMonths(m0, 1), -1), cols = showSat() ? 6 : 5, crewN = crewList().filter((p) => lvlOf(p) !== "other").length;
  const weeks = []; for (let w = first; w <= last; w = addDays(w, 7)) weeks.push(w);
  const used = new Set();
  let h = `<div class="month" style="--cols:${cols}">${weekDays(first).map((d) => `<div class="mh">${esc(dayName(d))}${isWorkday(d) ? "" : " <small>opt</small>"}</div>`).join("")}`;
  weeks.forEach((w) => weekDays(w).forEach((d) => {
    const inM = d.slice(0, 7) === m0.slice(0, 7), I = dayInfo(d);
    const jobs = Object.entries(I.byJ).map(([jid, as]) => [jid, new Set(as.map((a) => a.pid)).size]).sort((a, b) => b[1] - a[1]);
    jobs.forEach(([jid]) => used.add(jid));
    const booked = Object.values(I.byP).filter((as) => as.some((a) => a.jobId !== "off")).length, off = Object.values(I.byP).filter((as) => as.every((a) => a.jobId === "off")).length;
    h += `<button class="md${inM ? "" : " out"}${isWorkday(d) ? "" : " optd"}${d === today() ? " today" : ""}${I.flags.length ? " bad" : ""}" data-gotoday="${d}" aria-label="${esc(dayLong(d))}: ${booked} booked${I.flags.length ? ", " + I.flags.length + " problems" : ""}">
      <span class="n">${parseD(d).getDate()}${I.flags.length ? ' <span class="w">⚠' + I.flags.length + "</span>" : ""}</span>
      ${jobs.map(([jid, n]) => `<span class="mb" style="--c:${jobColor(jid)}"><span>${esc((jobById(jid) || {}).name || "Job")}</span><b>${n}</b></span>`).join("")}
      ${booked || off ? `<span class="ft">${booked}/${crewN}${off ? " · " + off + " off" : ""}</span>` : ""}</button>`;
  }));
  h += `</div><p class="note">Each bar is a job with how many are on it. The bottom line is people booked out of the crew. Tap a day to change it.</p>`;
  const L = [...used].map(jobById).filter(Boolean);
  if (L.length) h += `<div class="crew">${L.map((j) => `<a class="pc" href="#/job/${enc(j.id)}" style="text-decoration:none"><span class="lv" style="background:${jobColor(j.id)};min-width:12px;height:12px;padding:0;border-radius:3px"></span>${esc(j.name)}</a>`).join("")}</div>`;
  return h;
}

function dayView(d) {
  const I = dayInfo(d), crew = crewList();
  const booked = Object.keys(I.byP).filter((pid) => I.byP[pid].some((a) => a.jobId !== "off")).length;
  const off = crew.filter((p) => I.byP[p.id]?.every((a) => a.jobId === "off"));
  const jobs = S.jobs.filter((j) => I.byJ[j.id] || onSchedule(j, d)).sort((a, b) => (I.byJ[b.id]?.length || 0) - (I.byJ[a.id]?.length || 0) || a.name.localeCompare(b.name));
  let h = `<div class="stat"><span><b>${booked}</b> on jobs</span><span><b>${I.free.length}</b> not booked</span><span><b>${off.length}</b> off</span><span><b style="color:${I.flags.length ? "var(--red)" : "var(--green)"}">${I.flags.length}</b> ${I.flags.length === 1 ? "problem" : "problems"}</span></div>`;
  h += I.flags.map((f) => `<div class="flag${f.amber ? " amber" : ""}">⚠ <span>${f.text}</span></div>`).join("");
  if (!I.flags.length && booked) h += `<div class="ok">✓ Every apprentice has a journeyman and nobody is double-booked.</div>`;
  h += jobs.map((j) => {
    const as = I.byJ[j.id] || [], ids = [...new Set(as.map((a) => a.pid))];
    const need = +j.need || 0, flag = I.flags.find((f) => f.jobId === j.id);
    return `<div class="card jc" style="--c:${jobColor(j.id)}"><div class="t"><h3><a href="#/job/${enc(j.id)}">${esc(j.name)}</a></h3>${statusTag(j)}</div>
      <div class="note">${esc(j.address || "No address yet")}${need ? ` · needs ${need}` : ""}</div>
      <div class="crew">${ids.map((pid) => { const p = person(pid), a = as.find((x) => x.pid === pid); return `<button class="pc${I.badP.has(pid) ? " bad" : ""}" data-asg="${esc(a.id)}">${lvBadge(p)}${esc(p.name)}${(+a.hours || S.cfg.hours) !== S.cfg.hours ? ` <small>${a.hours}h</small>` : ""}</button>`; }).join("") || `<span class="note">Nobody scheduled</span>`}</div>
      <div class="btns" style="margin-top:8px"><button class="btn sm alt" data-addcrew="${esc(j.id)}">+ Crew</button>${need && ids.length < need && isWorkday(d) ? `<span class="tag red" style="align-self:center">Short ${need - ids.length}</span>` : ""}${flag ? "" : ""}</div></div>`;
  }).join("") || `<div class="empty">No jobs are Awarded or In progress on this day. Mark a job Awarded on the Jobs tab to schedule it.</div>`;
  h += `<div class="btns" style="margin:4px 0 6px"><button class="btn sm alt" data-otherjob="${d}">+ Another job</button><button class="btn sm alt" data-copyweek="${d}">Copy this day to the rest of the week</button></div>`;
  h += `<h2 class="sect">Not booked</h2><div class="crew">${I.free.map((p) => `<button class="pc" data-book="${esc(p.id)}|${d}">${lvBadge(p)}${esc(p.name)}</button>`).join("") || `<span class="note">Everyone is booked.</span>`}</div>`;
  if (off.length) h += `<h2 class="sect">Off</h2><div class="crew">${off.map((p) => `<button class="pc" data-book="${esc(p.id)}|${d}">${lvBadge(p)}${esc(p.name)}</button>`).join("")}</div>`;
  return h;
}

function weekView(wk) {
  const days = weekDays(wk), info = Object.fromEntries(days.map((d) => [d, dayInfo(d)])), crew = crewList().filter((p) => lvlOf(p) !== "other" || days.some((d) => info[d].byP[p.id]));
  let h = `<div class="gridwrap"><table class="wk"><thead><tr><th class="p">Crew</th>${days.map((d) => `<th class="${d === today() ? "today" : ""}${isWorkday(d) ? "" : " optd"}"><button class="chip" data-gotoday="${d}" style="all:unset;cursor:pointer">${esc(dayName(d))}${isWorkday(d) ? "" : " <small>opt</small>"}<br><span style="font-weight:600;font-size:12px">${esc(dayShort(d))}</span></button></th>`).join("")}</tr></thead><tbody>`;
  h += crew.map((p) => `<tr><th class="p">${lvBadge(p)} ${esc(p.name)}</th>${days.map((d) => {
    const as = info[d].byP[p.id] || [];
    const inner = as.length ? as.map((a) => a.jobId === "off" ? `<span class="off">Off</span>` : `<span class="cj" style="--c:${jobColor(a.jobId)}">${esc((jobById(a.jobId) || {}).name || "Job")}</span>`).join("") : `<span class="free">–</span>`;
    return `<td class="${info[d].badP.has(p.id) ? "bad" : ""}${isWorkday(d) ? "" : " optd"}"><button data-cell="${esc(p.id)}|${d}" aria-label="${esc(p.name)}, ${esc(dayLong(d))}">${inner}</button></td>`;
  }).join("")}</tr>`).join("");
  h += `</tbody><tfoot><tr><th class="p">Booked</th>${days.map((d) => { const n = Object.values(info[d].byP).filter((as) => as.some((a) => a.jobId !== "off")).length; return `<td>${n}/${crew.length}</td>`; }).join("")}</tr>
    <tr><th class="p">Problems</th>${days.map((d) => `<td style="color:${info[d].flags.length ? "var(--red)" : "var(--green)"};font-weight:700">${info[d].flags.length ? "⚠ " + info[d].flags.length : "✓"}</td>`).join("")}</tr></tfoot></table></div>
    <p class="note">Tap a square to put someone on a job, mark them off, or clear it. Red outline: apprentice without enough journeymen, or double-booked.</p>`;
  const allFlags = days.flatMap((d) => info[d].flags.map((f) => ({ ...f, d })));
  if (allFlags.length) h += `<h2 class="sect">Problems this week</h2>` + allFlags.map((f) => `<div class="flag${f.amber ? " amber" : ""}">⚠ <span><b>${esc(dayName(f.d))}</b> · ${f.text}</span></div>`).join("");
  const jobs = S.jobs.filter((j) => days.some((d) => info[d].byJ[j.id] || onSchedule(j, d)));
  h += `<h2 class="sect">Crew per job</h2><div class="card" style="padding:4px 10px;overflow-x:auto"><table class="cap"><tr><th>Job</th>${days.map((d) => `<th>${esc(dayName(d))}</th>`).join("")}</tr>`
    + (jobs.map((j) => `<tr><td><a href="#/job/${enc(j.id)}" style="color:inherit"><span class="lv" style="background:${jobColor(j.id)};min-width:10px;height:10px;padding:0;border-radius:3px"></span> ${esc(j.name)}</a>${+j.need ? `<div class="note">needs ${+j.need}</div>` : ""}</td>${days.map((d) => { const n = new Set((info[d].byJ[j.id] || []).map((a) => a.pid)).size, need = +j.need || 0; const due = onSchedule(j, d) && isWorkday(d); return `<td class="${need && due && n < need ? "short" : ""}">${n || (due ? "0" : "")}</td>`; }).join("")}</tr>`).join("") || `<tr><td colspan="${days.length + 1}" class="note">No working jobs this week.</td></tr>`)
    + `<tr><td><b>Not booked</b></td>${days.map((d) => `<td><b>${info[d].free.length}</b></td>`).join("")}</tr></table></div>`;
  return h;
}

/* assignment sheets */
function cellSheet(pid, d) {
  const p = person(pid), as = asgOn(d).filter((a) => a.pid === pid), cur = as[0]?.jobId || "";
  // Every open job, working ones first (Awarded or In progress on this day), then the rest by name. The list scrolls when long.
  const open = (j) => !["Complete", "Lost"].includes(j.status) || as.some((a) => a.jobId === j.id);
  const rank = (j) => (as.some((a) => a.jobId === j.id) || onSchedule(j, d) ? 0 : 1);
  const jobs = S.jobs.filter(open).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const opt = (val, label, sub) => `<label class="pick"><input type="radio" name="cj" value="${esc(val)}"${val === cur ? " checked" : ""}><span class="grow">${label}${sub ? `<div class="mt">${sub}</div>` : ""}</span></label>`;
  const I = dayInfo(d);
  sheet(`<h2>${lvBadge(p)} ${esc(p.name)}</h2><p class="note" style="margin-top:0">${esc(dayLong(d))}${as.length > 1 ? ` · now on ${as.length} jobs, picking one replaces them` : ""}</p>
    <div class="list">${opt("off", "Off (vacation, sick, school)")}${opt("", "Not booked")}</div>
    <div class="note" style="margin:12px 0 4px">${jobs.length} open job${jobs.length === 1 ? "" : "s"}${jobs.length > 6 ? ", scroll for more" : ""}</div>
    <div class="list joblist">${jobs.map((j) => { const n = (I.byJ[j.id] || []).filter((a) => a.pid !== pid).map((a) => pname(a.pid)); return opt(j.id, `<span class="lv" style="background:${jobColor(j.id)};min-width:10px;height:10px;padding:0;border-radius:3px"></span> ${esc(j.name)}${rank(j) ? ` <span class="tag ${JCOL[j.status] || ""}">${esc(j.status)}</span>` : ""}`, n.length ? "With " + esc(n.join(", ")) : "Nobody else yet"); }).join("") || `<div class="empty">No open jobs. Add one on the Jobs tab.</div>`}</div>
    <div class="form" style="margin-top:12px"><label>Hours<input id="cjHours" type="number" inputmode="decimal" value="${esc(as[0]?.hours || S.cfg.hours)}"></label>
    <label style="justify-content:flex-end"><span style="display:flex;gap:8px;align-items:center;color:var(--ink);min-height:44px"><input type="checkbox" id="cjWeek"> Rest of this week too</span></label>
    <label class="w">Note (optional)<input id="cjNote" value="${esc(as[0]?.note || "")}" placeholder="e.g. meet at shop 6:30, bring the lift"></label></div>
    <div class="btns" style="margin-top:12px"><button class="btn blue wide" data-cellsave="${esc(pid)}|${d}">Save</button></div>`);
}
function setPersonDay(pid, d, jobId, hours, note) {
  asgOn(d).filter((a) => a.pid === pid).forEach((a) => drop("asg", a.id));
  if (jobId) put("asg", { id: uid("a"), date: d, pid, jobId, hours: +hours || S.cfg.hours, note: note || "", by: me.name, at: Date.now() });
}
// "Rest of this week" fills the standard days only (Mon-Thu), never the optional Friday
function restOfWeek(d) { return stdDays(monday(d)).filter((x) => x > d); }

function crewSheet(jobId, d) {
  const j = jobById(jobId), I = dayInfo(d), on = new Set((I.byJ[jobId] || []).map((a) => a.pid));
  sheet(`<h2>${esc(j.name)}</h2><p class="note" style="margin-top:0">Who is on this job ${esc(dayLong(d))}?</p>
    <div class="list">${crewList().map((p) => { const as = I.byP[p.id] || [], else_ = as.filter((a) => a.jobId !== jobId); const where = else_.map((a) => a.jobId === "off" ? "Off" : "On " + ((jobById(a.jobId) || {}).name || "a job")).join(", ");
      return `<label class="pick"><input type="checkbox" name="cw" value="${esc(p.id)}"${on.has(p.id) ? " checked" : ""}>${lvBadge(p)}<span class="grow">${esc(p.name)}<div class="mt">${esc(lvlText(p))}${where ? " · <b style='color:var(--amber)'>" + esc(where) + "</b>" : ""}</div></span></label>`; }).join("")}</div>
    <p class="note">Someone already on another job is moved here. Apprentices: ${S.cfg.ratio} per journeyman on site.</p>
    <label style="display:flex;gap:8px;align-items:center;margin:10px 0"><input type="checkbox" id="cwWeek"> Same crew for the rest of this week</label>
    <div class="btns"><button class="btn blue wide" data-crewsave="${esc(jobId)}|${d}">Save crew</button></div>`);
}
function saveCrew(jobId, d, ids, week) {
  const days = [d, ...(week ? restOfWeek(d) : [])];
  for (const day of days) {
    const cur = asgOn(day).filter((a) => a.jobId === jobId);
    cur.filter((a) => !ids.includes(a.pid)).forEach((a) => drop("asg", a.id));
    ids.forEach((pid) => { if (!cur.some((a) => a.pid === pid)) { if (day !== d && asgOn(day).some((a) => a.pid === pid)) return; setPersonDay(pid, day, jobId); } });
  }
}
function asgSheet(id) {
  const a = S.asg.find((x) => x.id === id); if (!a) return;
  cellSheet(a.pid, a.date);
}
function copyWeek(d) {
  const src = asgOn(d); let n = 0;
  if (!src.length) { toast("Nobody is scheduled on this day yet"); return; }
  restOfWeek(d).forEach((day) => { src.forEach((a) => { if (asgOn(day).some((x) => x.pid === a.pid)) return; put("asg", { ...a, id: uid("a"), date: day, at: Date.now(), by: me.name }); n++; }); });
  toast(n ? `Copied ${n} assignments to the rest of the week` : "The rest of the week is already filled in");
  route();
}

/* =================== JOBS =================== */
function renderJobs(v) {
  const F = { Working: (j) => WORKING.includes(j.status), Bidding: (j) => ["Budgeting", "Quoted"].includes(j.status), "On hold": (j) => j.status === "On hold", Done: (j) => ["Complete", "Lost"].includes(j.status), All: () => true };
  const d = today(), I = dayInfo(d), q = UI.jq.toLowerCase();
  const L = S.jobs.filter(F[UI.jf]).filter((j) => !q || [j.name, j.customer, j.address, j.contact].join(" ").toLowerCase().includes(q))
    .sort((a, b) => (I.byJ[b.id]?.length || 0) - (I.byJ[a.id]?.length || 0) || (b.updated || 0) - (a.updated || 0));
  v.innerHTML = `<div class="head"><span class="tape">Active jobs</span>${jobsSeg("list")}<span class="sp"></span><button class="btn blue sm" data-newjob>+ New job</button></div>
    <div class="search"><input id="jq" type="search" placeholder="Search jobs, customers, addresses" value="${esc(UI.jq)}"></div>
    <div class="chips">${Object.keys(F).map((k) => `<button class="chip${UI.jf === k ? " on" : ""}" data-jf="${k}">${k} · ${S.jobs.filter(F[k]).length}</button>`).join("")}</div>
    <div class="list" id="jrows">${L.map((j) => { const crew = [...new Set((I.byJ[j.id] || []).map((a) => a.pid))], tools = toolsAt(j).length, mats = (j.site || []).length;
      return `<a class="row" href="#/job/${enc(j.id)}" style="border-left:5px solid ${jobColor(j.id)};padding-left:10px"><span><div class="nm">${esc(j.name)}</div><div class="mt">${esc([j.customer, j.address].filter(Boolean).join(" · ") || "No address yet")}</div>
        <div class="mt">${[crew.length ? crew.length + " on site today" : "", tools ? tools + " tool" + (tools > 1 ? "s" : "") : "", mats ? mats + " material" + (mats > 1 ? "s" : "") + " on site" : ""].filter(Boolean).join(" · ")}</div></span>
        <span class="r">${statusTag(j)}${j.start ? `<span class="note">Starts ${esc(dayShort(j.start))}</span>` : ""}</span></a>`; }).join("") || `<div class="empty">${S.jobs.length ? "No jobs match." : "No jobs yet. Tap New job."}</div>`}</div>
    <p class="note">These are the same jobs as the Jobs tab in Shop inventory. Prints and material checks stay there: <a href="../inventory.html#jobs">open Shop inventory jobs</a>.</p>`;
}

function renderJob(v, id) {
  const j = jobById(id);
  if (!j) { v.innerHTML = `<div class="empty">That job was not found. <a href="#/jobs">Back to jobs</a></div>`; return; }
  const wk = monday(UI.jobWeek || today()), days = weekDays(wk);
  const tools = toolsAt(j), mats = j.site || [], lead = person(j.lead);
  const info = [["Customer", esc(j.customer)], ["Contact", esc(j.contact)], ["Phone", j.phone ? `<a href="${telHref(j.phone)}">${esc(j.phone)}</a>` : ""], ["Address", esc(j.address)],
    ["Lead", lead ? lvBadge(lead) + " " + esc(lead.name) : ""], ["Start", j.start ? esc(dayShort(j.start)) : ""], ["Duration", +j.days ? +j.days + " workdays (estimate)" : ""], ["Finish", jobEnd(j) ? esc(dayShort(jobEnd(j))) + (j.end ? "" : " (from duration)") : ""], ["Crew size", +j.need ? +j.need + " per day" : ""],
    ["Quote", +j.amount ? "$" + Math.round(j.amount).toLocaleString() : ""], ["Site notes", esc(j.siteNotes).replace(/\n/g, "<br>")], ["Notes", esc(j.notes).replace(/\n/g, "<br>")]].filter((r) => r[1]);
  v.innerHTML = `<p style="margin:0 0 6px"><a href="#/jobs" style="text-decoration:none">‹ All jobs</a></p>
    <div class="head" style="margin-bottom:6px"><h1 style="font-size:30px">${esc(j.name)}</h1>${statusTag(j)}<span class="sp"></span>${jobSeg(j, "info")}<button class="btn sm alt" data-editjob="${esc(j.id)}">Edit</button></div>
    <div class="two"><div>
      <div class="map">${j.address ? `<iframe title="Map of ${esc(j.address)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="${esc(mapsEmbed(j.address))}"></iframe>` : `<div class="nomap">Add the job address to see the map and directions.</div>`}</div>
      ${j.address ? `<div class="btns" style="margin:10px 0 4px"><a class="btn blue" style="flex:1" href="${esc(mapsDir(j.address))}" target="_blank" rel="noopener">Directions</a><a class="btn alt" href="${esc(mapsOpen(j.address))}" target="_blank" rel="noopener">Open in Google Maps</a></div>` : ""}
    </div><div>
      <div class="card" style="margin-top:10px">${info.length ? `<dl class="info">${info.map(([k, x]) => `<dt>${k}</dt><dd>${x}</dd>`).join("")}</dl>` : `<span class="note">No details yet. Tap Edit.</span>`}</div>
    </div></div>

    <h2 class="sect">Crew<span class="sp"></span><button class="iconbtn" style="width:36px;height:36px;font-size:18px" data-jweek="${addDays(wk, -7)}" aria-label="Previous week">‹</button><span class="note">Week of ${esc(dayShort(wk))}</span><button class="iconbtn" style="width:36px;height:36px;font-size:18px" data-jweek="${addDays(wk, 7)}" aria-label="Next week">›</button></h2>
    <div class="days">${days.map((d) => { const I = dayInfo(d), as = I.byJ[j.id] || [], f = I.flags.find((x) => x.jobId === j.id);
      return `<div class="dy${d === today() ? " today" : ""}"><b>${esc(dayName(d))} ${esc(dayShort(d))}${f ? ' <span style="color:var(--red)">⚠</span>' : ""}</b>${as.length ? as.map((a) => `<div>${lvBadge(person(a.pid))} ${esc(pname(a.pid))}</div>`).join("") : `<div class="note">${onSchedule(j, d) ? "Nobody yet" : "Not scheduled"}</div>`}
        <button class="btn sm alt" style="margin-top:6px;min-height:30px;width:100%" data-addcrew="${esc(j.id)}" data-d="${d}">Crew</button></div>`; }).join("")}</div>

    <h2 class="sect">Tools on site <span class="tag">${tools.length}</span><span class="sp"></span><button class="btn sm alt" data-sendtools="${esc(j.id)}">+ Send tools</button></h2>
    <div class="list">${tools.map((x) => `<div class="row"><span><div class="nm">${esc(x.name)}</div><div class="mt">${esc([x.code, x.tracker].filter(Boolean).join(" · "))}${x.out?.who ? " · carried by " + esc(pname(x.out.who)) : ""}${x.out?.since ? " · since " + esc(dayShort(ymd(x.out.since))) : ""}</div></span><span class="r"><button class="btn sm alt" data-toolback="${esc(x.id)}">Back to ${esc(x.loc || "shop")}</button></span></div>`).join("") || `<div class="empty">No tools on this job.</div>`}</div>

    <h2 class="sect">Materials on site <span class="tag">${mats.length}</span><span class="sp"></span><button class="btn sm alt" data-sendmats="${esc(j.id)}">+ Send materials</button></h2>
    <div class="list">${mats.map((m) => `<div class="row"><span><div class="nm">${esc(m.name)}</div><div class="mt">${fmtQ(m.qty)} ${esc(m.unit || "ea")} on site${m.at ? " · sent " + esc(dayShort(ymd(m.at))) : ""}${m.by ? " by " + esc(m.by) : ""}</div></span><span class="r"><button class="btn sm alt" data-matback="${esc(j.id)}|${esc(m.itemId)}">Return</button></span></div>`).join("") || `<div class="empty">Nothing sent to this job yet.</div>`}</div>
    <p class="note">Sending material takes it out of shop stock and counts it as used on this job. Bring leftovers back with Return so the shop count goes back up.</p>
    <p class="note"><a href="../inventory.html#jobs">Prints and material checks for this job are in Shop inventory</a>.</p>`;
}

function jobSheet(id) {
  const j = id ? jobById(id) : null, x = j || { status: "Awarded" };
  const f = (k, lab, o = {}) => `<label${o.w ? ' class="w"' : ""}>${lab}<input id="jf-${k}"${o.type ? ` type="${o.type}"` : ""}${o.type === "number" ? ' inputmode="decimal"' : ""}${o.ph ? ` placeholder="${esc(o.ph)}"` : ""} value="${esc(x[k] === 0 ? "" : x[k] ?? "")}"></label>`;
  sheet(`<h2>${j ? "Edit job" : "New job"}</h2><div class="form" style="margin-top:10px">
    ${f("name", "Job name", { w: 1, ph: "e.g. Hansen basement finish" })}
    <label>Status<select id="jf-status">${JST.map((s) => `<option${s === x.status ? " selected" : ""}>${s}</option>`).join("")}</select></label>
    <label>Lead<select id="jf-lead"><option value="">None</option>${crewList().filter(isSup).map((p) => `<option value="${esc(p.id)}"${p.id === x.lead ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
    ${f("customer", "Customer or GC")}${f("contact", "Contact")}${f("phone", "Phone", { type: "tel" })}${f("need", "Crew per day", { type: "number" })}
    ${f("address", "Job address", { w: 1, ph: "Street, Bozeman, MT" })}
    ${f("start", "Start", { type: "date" })}${f("days", "Est. duration (workdays)", { type: "number", ph: "e.g. 15" })}
    ${f("end", "Finish (optional, overrides duration)", { type: "date", w: 1 })}
    <label class="w">Site notes (gate code, parking, where to stage)<textarea id="jf-siteNotes">${esc(x.siteNotes || "")}</textarea></label>
    <label class="w">Notes<textarea id="jf-notes">${esc(x.notes || "")}</textarea></label></div>
    <div class="btns" style="margin-top:12px"><button class="btn blue wide" data-jobsave="${esc(j ? j.id : "")}">${j ? "Save" : "Create job"}</button></div>`);
}
function saveJob(id) {
  const g = (k) => ($("#jf-" + k)?.value ?? "").trim();
  if (!g("name")) { toast("Give the job a name"); return; }
  const old = id ? jobById(id) : null;
  const j = old ? { ...old } : { id: uid("j"), created: Date.now(), by: me.name, prints: [], checks: [], history: [], amount: 0, due: "" };
  ["name", "status", "lead", "customer", "contact", "phone", "address", "start", "end", "siteNotes", "notes"].forEach((k) => (j[k] = g(k)));
  j.need = +g("need") || 0; j.days = +g("days") || 0;
  if (!old || old.status !== j.status) (j.history ||= []).unshift({ at: Date.now(), by: me.name, what: old ? old.status + " to " + j.status : "Created as " + j.status });
  j.updated = Date.now();
  if (jobsMissing) { toast("Jobs cannot be saved until supabase/jobs.sql is run in Supabase"); return; }
  put("jobs", j); closeSheet(); location.hash = "#/job/" + enc(j.id); route();
}

/* tools to a job */
function sendToolsSheet(jobId) {
  const j = jobById(jobId), I = dayInfo(today());
  const here = (I.byJ[jobId] || []).map((a) => a.pid);
  const carriers = [...new Set([j.lead, ...here, me.pid].filter(Boolean))];
  const T = S.items.filter((x) => isTool(x) && toolJob(x)?.id !== jobId).sort((a, b) => !!a.out - !!b.out || a.name.localeCompare(b.name));
  sheet(`<h2>Send tools to ${esc(j.name)}</h2>
    <div class="search" style="margin-top:8px"><input id="stq" type="search" placeholder="Search tools"></div>
    <div class="list" id="stl">${T.map((x) => `<label class="pick" data-name="${esc((x.name + " " + (x.code || "")).toLowerCase())}"><input type="checkbox" name="st" value="${esc(x.id)}"><span class="grow">${esc(x.name)}<div class="mt">${esc(toolWhere(x))}</div></span></label>`).join("") || `<div class="empty">No tools in the inventory yet. Add them in Shop inventory with the Tools category.</div>`}</div>
    <div class="form" style="margin-top:12px"><label class="w">Carried by<select id="stWho">${crewList().map((p) => `<option value="${esc(p.id)}"${p.id === carriers[0] ? " selected" : ""}>${esc(p.name)}${here.includes(p.id) ? " (on this job today)" : ""}</option>`).join("")}</select></label></div>
    <div class="btns" style="margin-top:12px"><button class="btn blue wide" data-toolsave="${esc(jobId)}">Send to job</button></div>`);
}
function toolWhere(x) { const o = x.out; if (!o) return "In " + (x.loc || "the shop"); const j = toolJob(x); return (j ? "At " + j.name : o.job ? "At " + o.job : "Out") + (o.who ? " with " + pname(o.who) : ""); }
function sendTools(jobId, ids, who) {
  const j = jobById(jobId);
  ids.forEach((id) => { const x = S.items.find((i) => i.id === id); if (!x) return; put("items", { ...x, out: { who, since: Date.now(), job: j.name, jobId } }); logMove(x, "out", 1, j.name); });
  toast(ids.length + " tool" + (ids.length > 1 ? "s" : "") + " sent to " + j.name);
}
function toolBack(id) { const x = S.items.find((i) => i.id === id); if (!x) return; const jn = x.out?.job || ""; put("items", { ...x, out: null }); logMove(x, "in", 1, jn); toast(x.name + " back in " + (x.loc || "the shop")); route(); }

/* materials to a job */
function sendMatsSheet(jobId) {
  const j = jobById(jobId);
  const M = S.items.filter((x) => !isTool(x)).sort((a, b) => a.name.localeCompare(b.name));
  sheet(`<h2>Send materials to ${esc(j.name)}</h2><p class="note" style="margin-top:0">Type how many of each are going. They come out of shop stock.</p>
    <div class="search"><input id="smq" type="search" placeholder="Search, e.g. 1/2 emt or 12/2"></div>
    <div class="list" id="sml">${M.map((x) => `<div class="pick" data-name="${esc((x.name + " " + (x.part || "") + " " + (x.cat || "")).toLowerCase())}"><span class="grow">${esc(x.name)}<div class="mt">${fmtQ(+x.qty || 0)} ${esc(x.unit || "ea")} in ${esc(x.loc || "shop")}</div></span><input type="number" inputmode="decimal" min="0" placeholder="0" data-mq="${esc(x.id)}" aria-label="How many ${esc(x.name)}"></div>`).join("") || `<div class="empty">No materials in the inventory yet.</div>`}</div>
    <div class="btns" style="margin-top:12px"><button class="btn blue wide" data-matsave="${esc(jobId)}">Send to job</button></div>`);
}
// What each job has used from shop stock at the item's cost (for job cost). Jobs from before the ledger start from what is on site.
function matLedger(j) { if (!Array.isArray(j.matLog)) j.matLog = (j.site || []).map((m) => ({ at: m.at || Date.now(), itemId: m.itemId, name: m.name, unit: m.unit, qty: m.qty, cost: +(S.items.find((i) => i.id === m.itemId) || {}).cost || 0 })); else j.matLog = [...j.matLog]; return j.matLog; }
function sendMats(jobId, list) {
  const j = { ...jobById(jobId) }; matLedger(j); j.site = [...(j.site || [])].map((m) => ({ ...m }));
  let low = [];
  list.forEach(([id, q]) => {
    const x = S.items.find((i) => i.id === id); if (!x || !(q > 0)) return;
    const have = +x.qty || 0; if (q > have) low.push(x.name);
    put("items", { ...x, qty: Math.max(0, have - q) }); logMove(x, "use", q, j.name);
    j.matLog.push({ at: Date.now(), itemId: id, name: x.name, unit: x.unit || "ea", qty: q, cost: +x.cost || 0, by: me.name });
    const m = j.site.find((s) => s.itemId === id);
    if (m) { m.qty += q; m.at = Date.now(); m.by = me.name; } else j.site.push({ itemId: id, name: x.name, unit: x.unit || "ea", qty: q, at: Date.now(), by: me.name });
  });
  j.updated = Date.now(); put("jobs", j);
  toast(low.length ? "Sent. Shop count was short on " + low.join(", ") + ", so it is now 0" : "Sent to " + j.name, low.length ? 6000 : 2600);
}
function matBackSheet(jobId, itemId) {
  const j = jobById(jobId), m = (j.site || []).find((s) => s.itemId === itemId); if (!m) return;
  sheet(`<h2>Return ${esc(m.name)}</h2><p class="note" style="margin-top:0">${fmtQ(m.qty)} ${esc(m.unit)} on ${esc(j.name)}. How many are coming back to the shop?</p>
    <div class="form"><label class="w">Coming back<input id="mbq" type="number" inputmode="decimal" value="${esc(m.qty)}"></label></div>
    <div class="btns" style="margin-top:12px"><button class="btn blue" style="flex:1" data-matret="${esc(jobId)}|${esc(itemId)}">Return to shop</button><button class="btn alt" data-matused="${esc(jobId)}|${esc(itemId)}">All used, clear it</button></div>`);
}
function matBack(jobId, itemId, q, usedUp) {
  const j = { ...jobById(jobId) }; matLedger(j); j.site = (j.site || []).map((m) => ({ ...m }));
  const m = j.site.find((s) => s.itemId === itemId); if (!m) return;
  const x = S.items.find((i) => i.id === itemId);
  if (!usedUp) { q = Math.min(Math.max(0, +q || 0), m.qty); if (x && q) { put("items", { ...x, qty: (+x.qty || 0) + q }); logMove(x, "return", q, j.name); }
    if (q) { const last = [...j.matLog].reverse().find((l) => l.itemId === itemId && l.qty > 0); j.matLog.push({ at: Date.now(), itemId, name: m.name, unit: m.unit, qty: -q, cost: last ? +last.cost || 0 : +(x || {}).cost || 0, by: me.name }); } m.qty -= q; }
  if (usedUp || m.qty <= 0) j.site = j.site.filter((s) => s !== m);
  j.updated = Date.now(); put("jobs", j); closeSheet();
  toast(usedUp ? m.name + " cleared from the job" : fmtQ(q) + " " + m.unit + " back in the shop"); route();
}

/* =================== CREW =================== */
function renderCrew(v) {
  const C = crewList(), d = today(), I = dayInfo(d);
  const counts = LEVELS.map(([k, l]) => [l, C.filter((p) => lvlOf(p) === k).length]).filter((x) => x[1]);
  v.innerHTML = `<div class="head"><span class="tape">Crew</span><span class="sp"></span><button class="btn blue sm" data-person="">+ Add employee</button></div>
    <div class="stat">${counts.map(([l, n]) => `<span><b>${n}</b> ${esc(n > 1 ? { "Master electrician": "master electricians", Journeyman: "journeymen", Apprentice: "apprentices", "Helper or office": "helpers or office" }[l] : l.toLowerCase())}</span>`).join("")}</div>
    <div class="list">${C.map((p) => { const as = I.byP[p.id] || []; const now = as.length ? as.map((a) => a.jobId === "off" ? "Off today" : "Today: " + ((jobById(a.jobId) || {}).name || "a job")).join(", ") : "Not booked today";
      return `<button class="row" data-person="${esc(p.id)}"><span style="display:flex;gap:10px;align-items:center">${lvBadge(p)}<span><div class="nm">${esc(p.name)}</div><div class="mt">${esc(lvlText(p))}${p.phone ? " · " + esc(p.phone) : ""}</div></span></span><span class="r"><span class="note">${esc(now)}</span></span></button>`; }).join("") || `<div class="empty">No employees yet. Tap Add employee.</div>`}</div>
    <h2 class="sect">Crew rules</h2>
    <div class="card"><div class="form">
      <label>Apprentices per journeyman on site<input type="number" inputmode="numeric" min="1" id="cfgRatio" value="${esc(S.cfg.ratio)}"></label>
      <label>Hours in a full day<input type="number" inputmode="decimal" id="cfgHours" value="${esc(S.cfg.hours)}"></label>
      <div class="w"><div class="note" style="margin-bottom:4px">These apprentice years must have a journeyman or master on the same job:</div><div class="btns">${YEARS.map(([y, l]) => `<label class="chip" style="flex-direction:row;color:var(--ink)"><input type="checkbox" data-supyear="${y}"${S.cfg.supYears.includes(y) ? " checked" : ""}> ${l}</label>`).join("")}</div></div>
      <div class="w"><div class="note" style="margin-bottom:4px">Standard workdays (used by "rest of this week", copy week, job durations and the Plan view). Other weekdays still show as optional:</div><div class="btns">${[[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"]].map(([g, l]) => `<label class="chip" style="flex-direction:row;color:var(--ink)"><input type="checkbox" data-stdday="${g}"${S.cfg.std.includes(g) ? " checked" : ""}> ${l}</label>`).join("")}</div></div>
      <label class="w" style="flex-direction:row;align-items:center;gap:8px;color:var(--ink)"><input type="checkbox" id="cfgSat"${S.cfg.saturday ? " checked" : ""}> Show Saturdays on the schedule</label>
    </div><div class="btns" style="margin-top:10px"><button class="btn sm" data-savecfg>Save rules</button></div>
    <p class="note">Montana commonly allows one apprentice per journeyman on a job site. Check with the state Electrical Board for your shop's exact ratio and change it here.</p></div>
    <p class="note">Employees here are the same list as "Who" in Shop inventory. Adding someone here does not give them a sign-in: the office still adds their email to the staff list in Supabase.</p>`;
}
function personSheet(id) {
  const p = id ? person(id) : { level: "apprentice", year: 1 };
  sheet(`<h2>${id ? esc(p.name) : "Add employee"}</h2><div class="form" style="margin-top:10px">
    <label class="w">Name<input id="pf-name" value="${esc(p.name || "")}" placeholder="First and last name"></label>
    <label>Level<select id="pf-level">${LEVELS.map(([k, l]) => `<option value="${k}"${k === lvlOf(p) ? " selected" : ""}>${l}</option>`).join("")}</select></label>
    <label id="pf-yearl"${lvlOf(p) === "apprentice" ? "" : " hidden"}>Apprentice year<select id="pf-year">${YEARS.map(([y, l]) => `<option value="${y}"${y === +(p.year || 1) ? " selected" : ""}>${l}</option>`).join("")}</select></label>
    <label>Phone<input id="pf-phone" type="tel" value="${esc(p.phone || "")}"></label>
    <label>Email<input id="pf-email" type="email" value="${esc(p.email || "")}"></label>
    <label>License number<input id="pf-lic" value="${esc(p.license || "")}"></label>
    <label>License expires<input id="pf-licx" type="date" value="${esc(p.licExp || "")}"></label>
    </div><div class="btns" style="margin-top:12px"><button class="btn blue" style="flex:1" data-personsave="${esc(id || "")}">${id ? "Save" : "Add"}</button>${id ? `<button class="btn red" data-personrm="${esc(id)}">Remove</button>` : ""}</div>
    ${id && p.phone ? `<div class="btns" style="margin-top:8px"><a class="btn alt" href="${telHref(p.phone)}">Call</a><a class="btn alt" href="sms:${esc(String(p.phone).replace(/[^\d+]/g, ""))}">Text</a></div>` : ""}`);
}
function savePerson(id) {
  const g = (k) => ($("#pf-" + k)?.value ?? "").trim();
  if (!g("name")) { toast("Type a name"); return; }
  const p = { ...(id ? person(id) : { id: uid("p") }), name: g("name"), level: g("level"), year: g("level") === "apprentice" ? +g("year") : 0, phone: g("phone"), email: g("email").toLowerCase(), license: g("lic"), licExp: g("licx") };
  delete p.gone; put("people", p); closeSheet(); route();
}
function removePerson(id) {
  const p = person(id); if (!p) return;
  const future = S.asg.filter((a) => a.pid === id && a.date >= today());
  future.forEach((a) => drop("asg", a.id));
  put("people", { ...p, gone: true }); closeSheet(); route();
  toast(p.name + " removed" + (future.length ? ", and taken off " + future.length + " upcoming days" : ""));
}

/* =================== TOOLS =================== */
function renderTools(v) {
  const q = UI.tq.toLowerCase(), T = S.items.filter(isTool).filter((x) => !q || [x.name, x.code, x.mfr, x.part, x.tracker].join(" ").toLowerCase().includes(q));
  const atJob = {}, withP = [], inShop = {};
  T.forEach((x) => { const j = toolJob(x); if (j) (atJob[j.id] ||= []).push(x); else if (x.out) withP.push(x); else (inShop[x.loc || "Shop"] ||= []).push(x); });
  const row = (x, sub) => `<button class="row" data-tool="${esc(x.id)}"><span><div class="nm">${esc(x.name)}</div><div class="mt">${esc(sub)}</div></span><span class="r">${x.tracker ? `<span class="tag blue">${esc(x.tracker)}</span>` : ""}</span></button>`;
  const nAt = Object.values(atJob).flat().length, nIn = Object.values(inShop).flat().length;
  v.innerHTML = `<div class="head"><span class="tape">Where are tools</span><a class="btn sm alt" href="../inventory.html#setup-locs" style="margin-left:auto">Edit locations</a></div>
    <div class="search"><input id="tq" type="search" placeholder="Search tools, e.g. bender, hilti, T-003" value="${esc(UI.tq)}"></div>
    <div class="stat"><span><b>${nAt}</b> on job sites</span><span><b>${withP.length}</b> out with people</span><span><b>${nIn}</b> in the shop</span></div>
    ${Object.entries(atJob).map(([jid, xs]) => { const j = jobById(jid); return `<h2 class="sect"><span class="lv" style="background:${jobColor(jid)};min-width:12px;height:12px;padding:0;border-radius:3px"></span><a href="#/job/${enc(jid)}" style="color:inherit">${esc(j.name)}</a> <span class="tag">${xs.length}</span></h2><div class="list">${xs.map((x) => row(x, [x.code, x.out?.who ? "with " + pname(x.out.who) : "", x.out?.since ? "since " + dayShort(ymd(x.out.since)) : ""].filter(Boolean).join(" · "))).join("")}</div>`; }).join("")}
    ${withP.length ? `<h2 class="sect">Out with people <span class="tag">${withP.length}</span></h2><div class="list">${withP.map((x) => row(x, [x.code, "with " + pname(x.out.who), x.out.job ? "for " + x.out.job : ""].filter(Boolean).join(" · "))).join("")}</div>` : ""}
    ${Object.entries(inShop).sort((a, b) => locRank(a[0]) - locRank(b[0]) || a[0].localeCompare(b[0])).map(([l, xs]) => `<h2 class="sect">In ${esc(l)} <span class="tag">${xs.length}</span></h2><div class="list">${xs.map((x) => row(x, [x.code, x.mfr].filter(Boolean).join(" · "))).join("")}</div>`).join("")}
    ${T.length ? "" : `<div class="empty">${q ? "No tools match." : "No tools yet. Tools come from Shop inventory (anything in the Tools category)."}</div>`}`;
}
function locRank(l) { const i = (S.locs || []).indexOf(l); return i < 0 ? 999 : i; }
function homeList(x) { const L = (S.locs || []).filter((l) => !/^job site/i.test(l)); if (x.loc && !L.includes(x.loc)) L.unshift(x.loc); return L; }
function toolSheet(id) {
  const x = S.items.find((i) => i.id === id); if (!x) return;
  const jobs = S.jobs.filter((j) => WORKING.includes(j.status) || j.status === "On hold").sort((a, b) => a.name.localeCompare(b.name)), cur = toolJob(x);
  sheet(`<h2>${esc(x.name)}</h2><p class="note" style="margin-top:0">${esc(toolWhere(x))}${x.code ? " · " + esc(x.code) : ""}</p>
    <div class="form" style="margin-top:8px"><label class="w">Send to job<select id="tsJob">${jobs.map((j) => `<option value="${esc(j.id)}"${cur?.id === j.id ? " selected" : ""}>${esc(j.name)}</option>`).join("")}</select></label>
    <label class="w">Carried by<select id="tsWho">${crewList().map((p) => `<option value="${esc(p.id)}"${p.id === (x.out?.who || me.pid) ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label></div>
    <div class="btns" style="margin-top:12px"><button class="btn blue" style="flex:1" data-toolone="${esc(x.id)}"${jobs.length ? "" : " disabled"}>Send to job</button>${x.out ? `<button class="btn alt" data-toolback="${esc(x.id)}">Back to ${esc(x.loc || "shop")}</button>` : ""}</div>
    ${homeList(x).length ? `<div class="form" style="margin-top:14px"><label class="w">Home spot (where it goes back to)<select id="tsHome">${homeList(x).map((l) => `<option${l === x.loc ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label></div><div class="btns" style="margin-top:8px"><button class="btn alt" data-toolhome="${esc(x.id)}">Save home spot</button><a class="btn alt" href="../inventory.html#setup-locs">Add or rename locations</a></div>` : ""}
    <p class="note"><a href="../inventory.html#item-${esc(x.id)}">Open in Shop inventory</a> for photos, NFC tag and history.</p>`);
}

/* =================== events =================== */
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-act],[data-view],[data-day],[data-gotoday],[data-cell],[data-cellsave],[data-asg],[data-addcrew],[data-crewsave],[data-book],[data-otherjob],[data-copyweek],[data-jf],[data-newjob],[data-editjob],[data-jobsave],[data-jweek],[data-sendtools],[data-toolsave],[data-toolback],[data-toolhome],[data-toolone],[data-tool],[data-sendmats],[data-matsave],[data-matback],[data-matret],[data-matused],[data-person],[data-personsave],[data-personrm],[data-savecfg]");
  if (!t) return;
  const d = t.dataset;
  if (d.act === "close") return closeSheet();
  if (d.view) { UI.view = d.view; return route(); }
  if (d.day) { UI.day = d.day; return route(); }
  if (d.gotoday) { UI.day = d.gotoday; UI.view = "day"; return route(); }
  if (d.cell) { const [pid, day] = d.cell.split("|"); return cellSheet(pid, day); }
  if (d.book) { const [pid, day] = d.book.split("|"); return cellSheet(pid, day); }
  if (d.asg) return asgSheet(d.asg);
  if (d.cellsave !== undefined) {
    const [pid, day] = d.cellsave.split("|"); let jid = document.querySelector('input[name="cj"]:checked')?.value ?? "";
    if (asgMissing && !demo) { toast("Run supabase/crew.sql in Supabase first"); return; }
    const hrs = $("#cjHours").value, note = $("#cjNote").value.trim();
    [day, ...($("#cjWeek").checked ? restOfWeek(day) : [])].forEach((x) => setPersonDay(pid, x, jid, hrs, note));
    closeSheet(); return route();
  }
  if (d.addcrew) return crewSheet(d.addcrew, d.d || UI.day);
  if (d.crewsave) {
    const [jid, day] = d.crewsave.split("|");
    if (asgMissing && !demo) { toast("Run supabase/crew.sql in Supabase first"); return; }
    saveCrew(jid, day, [...document.querySelectorAll('input[name="cw"]:checked')].map((i) => i.value), $("#cwWeek").checked);
    closeSheet(); return route();
  }
  if (d.otherjob) {
    const L = S.jobs.filter((j) => !["Complete", "Lost"].includes(j.status) && !dayInfo(d.otherjob).byJ[j.id] && !onSchedule(j, d.otherjob)).sort((a, b) => a.name.localeCompare(b.name));
    return sheet(`<h2>Schedule another job</h2><p class="note" style="margin-top:0">Jobs that are not Awarded or In progress on ${esc(dayLong(d.otherjob))}.</p><div class="list">${L.map((j) => `<button class="row" data-addcrew="${esc(j.id)}" data-d="${d.otherjob}"><span><div class="nm">${esc(j.name)}</div><div class="mt">${esc(j.address || "")}</div></span><span class="r">${statusTag(j)}</span></button>`).join("") || `<div class="empty">No other open jobs. Add one on the Jobs tab.</div>`}</div>`);
  }
  if (d.copyweek) return copyWeek(d.copyweek);
  if (d.jf) { UI.jf = d.jf; return route(); }
  if (d.newjob !== undefined) return jobSheet("");
  if (d.editjob) return jobSheet(d.editjob);
  if (d.jobsave !== undefined) return saveJob(d.jobsave);
  if (d.jweek) { UI.jobWeek = d.jweek; return route(); }
  if (d.sendtools) return sendToolsSheet(d.sendtools);
  if (d.toolhome) { const x = S.items.find((i) => i.id === d.toolhome), v = $("#tsHome")?.value; if (x && v && v !== x.loc) { put("items", { ...x, loc: v }); toast(x.name + " now lives in " + v); } closeSheet(); return route(); }
  if (d.toolsave) { const ids = [...document.querySelectorAll('input[name="st"]:checked')].map((i) => i.value); if (!ids.length) { toast("Tick the tools that are going"); return; } sendTools(d.toolsave, ids, $("#stWho").value); closeSheet(); return route(); }
  if (d.toolone) { sendTools($("#tsJob").value, [d.toolone], $("#tsWho").value); closeSheet(); return route(); }
  if (d.toolback) { closeSheet(); return toolBack(d.toolback); }
  if (d.tool) return toolSheet(d.tool);
  if (d.sendmats) return sendMatsSheet(d.sendmats);
  if (d.matsave) { const L = [...document.querySelectorAll("[data-mq]")].map((i) => [i.dataset.mq, +i.value]).filter((x) => x[1] > 0); if (!L.length) { toast("Type a quantity next to what is going"); return; } sendMats(d.matsave, L); closeSheet(); return route(); }
  if (d.matback) { const [jid, iid] = d.matback.split("|"); return matBackSheet(jid, iid); }
  if (d.matret) { const [jid, iid] = d.matret.split("|"); return matBack(jid, iid, $("#mbq").value, false); }
  if (d.matused) { const [jid, iid] = d.matused.split("|"); return matBack(jid, iid, 0, true); }
  if (d.person !== undefined && !d.personsave && !d.personrm) return personSheet(d.person);
  if (d.personsave !== undefined) return savePerson(d.personsave);
  if (d.personrm) { if (t.dataset.sure) return removePerson(d.personrm); t.dataset.sure = 1; t.textContent = "Tap again to remove"; return; }
  if (d.savecfg !== undefined) {
    S.cfg = { ...S.cfg, ratio: Math.max(1, +$("#cfgRatio").value || 1), hours: +$("#cfgHours").value || 10, std: (() => { const x = [...document.querySelectorAll("[data-stdday]:checked")].map((i) => +i.dataset.stdday); return x.length ? x : [...CFG0.std]; })(), saturday: $("#cfgSat").checked, supYears: [...document.querySelectorAll("[data-supyear]:checked")].map((i) => +i.dataset.supyear) };
    saveCfg(); toast("Crew rules saved"); return route();
  }
});
document.addEventListener("input", (e) => {
  const id = e.target.id;
  if (id === "jq") { UI.jq = e.target.value; const pos = e.target.selectionStart; route(); const n = $("#jq"); n.focus(); n.setSelectionRange(pos, pos); }
  if (id === "tq") { UI.tq = e.target.value; const pos = e.target.selectionStart; route(); const n = $("#tq"); n.focus(); n.setSelectionRange(pos, pos); }
  if (id === "stq" || id === "smq") { const q = e.target.value.toLowerCase().split(/\s+/).filter(Boolean); document.querySelectorAll(id === "stq" ? "#stl [data-name]" : "#sml [data-name]").forEach((r) => { r.hidden = !q.every((w) => r.dataset.name.includes(w)); }); }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "planBids") { UI.bids = e.target.checked; route(); return; }
  if (e.target.id === "pf-level") $("#pf-yearl").hidden = e.target.value !== "apprentice";
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#sheet").hidden) closeSheet(); });

/* =================== sign-in and loading =================== */
function loadScript(src) { return new Promise((ok, no) => { const el = document.createElement("script"); el.src = src; el.onload = ok; el.onerror = no; document.head.appendChild(el); }); }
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
async function pull() {
  const get = async (t) => { const { data, error } = await sb.from(t).select("id,data"); if (error) throw Object.assign(error, { table: t }); return data.map((r) => r.data); };
  const miss = (e) => /PGRST205|42P01|does not exist|schema cache/i.test((e.message || "") + (e.code || ""));
  S.people = await get("people");
  S.items = await get("items");
  try { S.jobs = await get("jobs"); jobsMissing = false; } catch (e) { if (!miss(e)) throw e; jobsMissing = true; S.jobs = []; }
  try { const from = addDays(monday(today()), -35); const { data, error } = await sb.from("crew_assign").select("id,data").gte("data->>date", from); if (error) throw error; S.asg = data.map((r) => r.data); asgMissing = false; loadedFrom = from; }
  catch (e) { if (!miss(e)) throw e; asgMissing = true; S.asg = []; }
  const { data: m } = await sb.from("meta").select("id,data").eq("id", "crew").maybeSingle();
  S.cfg = cfgFrom(m?.data);
  const { data: lm } = await sb.from("meta").select("id,data").eq("id", "locs").maybeSingle();
  S.locs = Array.isArray(lm?.data?.list) ? lm.data.list : [];
  if (PF.ready) await loadPerf(); // job hours for the dashboard, once it has been opened
}
function live() {
  const map = { people: "people", jobs: "jobs", items: "items", crew_assign: "asg" };
  sb.channel("work").on("postgres_changes", { event: "*", schema: "public" }, (p) => {
    if (perfLive(p)) return;
    if (p.table === "meta") { if (p.new?.id === "crew") { S.cfg = cfgFrom(p.new.data); refresh(); } if (p.new?.id === "locs" && Array.isArray(p.new.data?.list)) { S.locs = p.new.data.list; refresh(); } return; }
    const k = map[p.table]; if (!k) return;
    if (p.eventType === "DELETE") S[k] = S[k].filter((x) => x.id !== p.old.id);
    else { const o = p.new.data, i = S[k].findIndex((x) => x.id === o.id); if (i < 0) S[k].push(o); else S[k][i] = o; }
    refresh();
  }).subscribe();
}
let loadedFrom = "", loadingFrom = "";
/* The first load brings five weeks back and everything ahead. Paging further back fetches the older range once. */
async function ensureLoaded(from) {
  if (demo || !sb || asgMissing || !loadedFrom || from >= loadedFrom || loadingFrom) return;
  loadingFrom = from;
  try {
    const { data, error } = await sb.from("crew_assign").select("id,data").gte("data->>date", from).lt("data->>date", loadedFrom);
    if (error) throw error;
    data.forEach((r) => { if (!S.asg.some((a) => a.id === r.id)) S.asg.push(r.data); });
    loadedFrom = from; route();
  } catch (e) { toast("Could not load older schedule: " + (e.message || e)); }
  finally { loadingFrom = ""; }
}
let refT;
function refresh() { clearTimeout(refT); refT = setTimeout(() => { if (!$("#sheet").hidden) { dirty = true; return; } const a = document.activeElement; if (a && a.matches("input,textarea,select")) { dirty = true; return; } route(); }, 250); }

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
  me.email = data.session.user.email || "";
  const { data: ok } = await sb.rpc("is_staff");
  if (!ok) { await sb.auth.signOut({ scope: "local" }); return signInView(me.email + " is not on the staff list. Ask the office to add it in Supabase."); }
  $("#view").innerHTML = `<div class="empty">Loading…</div>`;
  try { await pull(); } catch (e) { $("#view").innerHTML = `<div class="empty">Could not load from the database: ${esc(e.message || e)}</div>`; return; }
  const { data: st } = await sb.from("staff").select("name").ilike("email", me.email).maybeSingle();
  me.name = (st?.name || "").trim() || me.email.split("@")[0];
  const p = S.people.find((x) => (x.email && x.email === me.email.toLowerCase()) || x.name.toLowerCase() === me.name.toLowerCase());
  me.pid = p?.id || ""; if (p) me.name = p.name;
  $("#who").textContent = me.name;
  route(); live();
  document.addEventListener("visibilitychange", async () => { if (document.visibilityState === "visible") { try { await pull(); refresh(); } catch (e) {} } });
}

/* ---------- demo data (only when there is no database) ---------- */
function startDemo() {
  demo = true;
  try { const s = JSON.parse(localStorage.getItem(LS) || "null"); if (s && s.people) S = { ...S, ...s, cfg: cfgFrom(s.cfg) }; } catch (e) {}
  if (!S.people.length) S = demoData();
  if (!Array.isArray(S.locs) || !S.locs.length) S.locs = [...new Set(S.items.map((x) => x.loc).filter(Boolean))];
  me = { email: "", name: "Dave", pid: "p1" };
  $("#who").textContent = "Demo";
  route();
}
function demoData() {
  const P = [["Dave", "master"], ["Mike", "journeyman"], ["Luis", "journeyman"], ["Tanner", "journeyman"], ["Jack", "apprentice", 3], ["Cody", "apprentice", 2], ["Ben", "apprentice", 1], ["Kyle", "apprentice", 4], ["Rachel", "other"]]
    .map(([name, level, year], i) => ({ id: "p" + (i + 1), name, level, year: year || 0, phone: "(406) 555-01" + String(10 + i) }));
  const t = today(), wk = monday(t);
  const J = [
    { id: "j1", name: "Hansen basement finish", status: "In progress", customer: "Mark Hansen", contact: "Mark", phone: "(406) 555-0181", address: "2310 W Babcock St, Bozeman, MT", start: addDays(wk, -21), end: addDays(wk, 10), need: 2, lead: "p2", siteNotes: "Side door code 4417. Park on the street, not the driveway.", site: [{ itemId: "m1", name: "12/2 NM-B Romex 250 ft", unit: "roll", qty: 2, at: Date.now() - 2 * 864e5, by: "Mike" }] },
    { id: "j2", name: "Bridger Dental tenant improvement", status: "Awarded", customer: "Langlas & Associates", contact: "Site super", address: "1627 W Main St, Bozeman, MT", start: wk, days: 40, need: 3, lead: "p3", siteNotes: "Check in at the GC trailer." },
    { id: "j3", name: "Four Corners shop service upgrade", status: "In progress", customer: "Valley Ag", address: "155 Amsterdam Rd, Belgrade, MT", start: addDays(wk, -21), days: 35, need: 2, lead: "p4" },
    { id: "j4", name: "Story Mill duplex", status: "Quoted", customer: "Gallatin Builders", address: "710 Bridger Dr, Bozeman, MT", amount: 38500, start: addDays(wk, 21), days: 30, need: 3 },
    { id: "j5", name: "Belgrade school gym lighting", status: "Awarded", customer: "Belgrade Schools", address: "303 N Hoffman St, Belgrade, MT", start: addDays(wk, 35), days: 15, need: 3, lead: "p4" },
    { id: "j6", name: "Big Sky condo remodel", status: "Budgeting", customer: "Private owner", address: "Big Sky, MT", start: addDays(wk, 49), days: 20, need: 2 },
  ].map((j) => ({ prints: [], checks: [], history: [], created: Date.now(), updated: Date.now(), ...j }));
  const A = [];
  const put_ = (d, pid, jobId, hours) => A.push({ id: uid("a"), date: d, pid, jobId, hours: hours || 10 });
  const sat = { std: CFG0.std }, isStd = (d) => sat.std.includes(parseD(d).getDay());
  [-14, -7, 0, 7, 14].forEach((w) => Array.from({ length: 5 }, (_, i) => addDays(addDays(wk, w), i)).filter(isStd).forEach((d, i) => {
    if (d > J[0].end) {} else { put_(d, "p2", "j1"); put_(d, "p5", "j1"); }
    if (w < 0) { put_(d, "p3", "j3"); put_(d, "p6", "j3"); put_(d, "p4", "j1"); put_(d, "p7", "j1"); put_(d, "p8", i === 3 ? "off" : "j3"); put_(d, "p1", "j3"); return; }
    if (w > 0) { put_(d, "p3", "j2"); put_(d, "p6", "j2"); put_(d, "p1", "j2"); put_(d, "p7", "j2"); put_(d, "p4", "j3"); put_(d, "p8", "j3"); if (d > J[0].end) { put_(d, "p2", "j2"); put_(d, "p5", "j2"); } return; }
    put_(d, "p3", "j2"); put_(d, "p6", "j2"); put_(d, "p7", "j2"); if (i === 3) put_(d, "p1", "j2", 8);
    put_(d, "p4", "j3"); if (i !== 2) put_(d, "p8", "j3");
    if (i === 2) { put_(d, "p8", "off"); }
    if (i === 3) put_(d, "p1", "j3", 4); else put_(d, "p1", "j2");
  }));
  // deliberate problems on Thursday: Luis is out, so Bridger Dental has two apprentices and one master, and Dave is split across two jobs
  // optional Friday: two people finishing up at Hansen
  put_(addDays(wk, 4), "p2", "j1", 8); put_(addDays(wk, 4), "p5", "j1", 8);
  const th = addDays(wk, 3); A.splice(A.findIndex((a) => a.date === th && a.pid === "p3"), 1); A.push({ id: uid("a"), date: th, pid: "p3", jobId: "off", hours: 8 });
  const items = [
    { id: "t1", name: "Greenlee 555 bender", kind: "tool", cat: "Tools", code: "T-001", loc: "Tool crib", out: { who: "p2", since: Date.now() - 4 * 864e5, job: "Hansen basement finish", jobId: "j1" } },
    { id: "t2", name: "Milwaukee M18 band saw", kind: "tool", cat: "Tools", code: "T-002", loc: "Tool crib", tracker: "ONE-KEY", out: { who: "p3", since: Date.now() - 864e5, job: "Bridger Dental tenant improvement", jobId: "j2" } },
    { id: "t3", name: "Fish tape 100 ft", kind: "tool", cat: "Tools", code: "T-003", loc: "Tool crib", out: { who: "p5", since: Date.now() - 2 * 864e5 } },
    { id: "t4", name: "Hilti TE 30 rotary hammer", kind: "tool", cat: "Tools", code: "T-004", loc: "Tool crib", tracker: "AirTag", out: null },
    { id: "t5", name: "Fluke T6-1000 meter", kind: "tool", cat: "Tools", code: "T-005", loc: "Tool crib", out: null },
    { id: "t6", name: "Little Giant 8 ft ladder", kind: "tool", cat: "Tools", code: "T-006", loc: "Storage Unit", out: { who: "p4", since: Date.now() - 3 * 864e5, job: "Four Corners shop service upgrade", jobId: "j3" } },
    { id: "m1", name: "12/2 NM-B Romex 250 ft", cat: "Wire", unit: "roll", qty: 6, loc: "Wire cage" },
    { id: "m2", name: "1/2\" EMT 10 ft", cat: "Conduit", unit: "stick", qty: 80, loc: "Conduit rack" },
    { id: "m3", name: "1/2\" EMT set-screw connector", cat: "Fittings", unit: "ea", qty: 140, loc: "A3" },
    { id: "m4", name: "4\" square box 2-1/8 deep", cat: "Boxes", unit: "ea", qty: 45, loc: "B2" },
    { id: "m5", name: "20A single-pole breaker QO", cat: "Breakers", unit: "ea", qty: 18, loc: "A7" },
  ];
  return { people: P, jobs: J, items, asg: A, cfg: { ...CFG0 } };
}

boot();
