/* Job performance (business suite): an all-jobs dashboard and a per-job drill-down, part of Jobs.
   Loaded after app.js and uses its helpers and state (S, sb, me, demo, put, sheet, route...).

   Where the numbers come from
     hours        time_entries charged to a job (Time keeping). Managers read the entries; crew read
                  weekly totals per job through job_hours() (supabase/jobcost.sql), never who or dollars.
     budget hrs   jobs.data.budgetHrs, percent complete jobs.data.pct (+ pctAt, pctBy, pctLog)
     material $   jobs.data.matLog: what Send materials took out of shop stock at the item's cost,
                  minus returns (older jobs without a log: what is on site now x current cost)
     dollars      job_costs (managers only): contract, material and other budgets, other direct costs
                  (rentals, subs, permits, material bought straight for the job), labor rate override;
                  row '_rates' holds labor cost per hour by level.

   Forecast (kept simple on purpose)
     with percent complete:  hours at completion = hours so far / percent complete
                             productivity = (percent complete x budget hours) / hours so far
                             finish = today + remaining hours at the last 3 weeks' pace
     without it:             hours so far + the last 3 weeks' pace to the planned finish
     dollars:                labor at the forecast hours x labor rate, material and other direct
                             = the larger of budget and spent so far */

const PF = { ready: false, loading: false, mgr: false, ent: [], wk: {}, last: {}, labor: {}, byP: {}, costs: {}, rates: null, missing: false, timeMissing: false, err: "" };
const RATES0 = { id: "_rates", master: 0, journeyman: 0, apprentice: 0, other: 0 };
const COSTK = ["Rental", "Equipment", "Subcontractor", "Material bought for the job", "Permit or fees", "Disposal", "Other"];
const LSP = "se.work.perf.demo.v1";
const r1 = (n) => Math.round((+n || 0) * 10) / 10;
const fH = (n) => { n = r1(n); return n.toLocaleString(undefined, { maximumFractionDigits: 1 }); };
const money = (n) => (n < 0 ? "−$" : "$") + Math.round(Math.abs(+n || 0)).toLocaleString();
const pctS = (x) => Math.round((+x || 0) * 100) + "%";
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const nstd = () => Math.max(1, (S.cfg.std || [1, 2, 3, 4]).length);
function countWD(a, b) { if (!a || !b || b < a) return 0; let n = 0; for (let d = a; d <= b; d = addDays(d, 1)) if (isWorkday(d)) n++; return n; }
function nextWD(d) { let x = addDays(d, 1); for (let i = 0; i < 14 && !isWorkday(x); i++) x = addDays(x, 1); return x; }
const canMoney = () => demo || PF.mgr;
const canPct = (j) => demo || PF.mgr || (me.pid && j.lead === me.pid);
const perfJobs = () => S.jobs.filter((j) => WORKING.includes(j.status) || j.status === "On hold");

/* ---------- loading ---------- */
function ensurePerf() {
  if (PF.ready || PF.loading) return PF.ready;
  if (demo) { perfDemo(); return true; }
  if (!sb) return false;
  PF.loading = true;
  loadPerf().finally(() => { PF.loading = false; route(); });
  return false;
}
const missErr = (e) => /PGRST20[0-9]|42P01|42883|does not exist|schema cache|Could not find/i.test((e?.message || "") + (e?.code || ""));
async function loadPerf() {
  if (demo) return perfDemo();
  PF.err = "";
  try {
    const { data: m, error: me_ } = await sb.rpc("is_time_manager");
    if (me_) { if (missErr(me_)) { PF.timeMissing = true; PF.mgr = false; } else throw me_; } else { PF.timeMissing = false; PF.mgr = !!m; }
    if (PF.mgr) {
      const { data, error } = await sb.from("time_entries").select("id,data").eq("data->>kind", "job");
      if (error) throw error;
      PF.ent = data.map((r) => r.data);
      const c = await sb.from("job_costs").select("id,data");
      if (c.error) { if (missErr(c.error)) { PF.missing = true; PF.costs = {}; } else throw c.error; }
      else { PF.missing = false; PF.costs = Object.fromEntries(c.data.map((r) => [r.id, r.data])); }
    } else if (!PF.timeMissing) {
      const { data, error } = await sb.rpc("job_hours");
      if (error) { if (missErr(error)) PF.missing = true; else throw error; }
      else { PF.missing = false; PF.rows = data; }
    }
    PF.rates = { ...RATES0, ...(PF.costs._rates || {}) };
    tally();
    PF.ready = true;
  } catch (e) { PF.err = e.message || String(e); PF.ready = true; }
}
// Hours per job per week (Monday key), last day charged, labor dollars and hours by person.
function tally() {
  PF.wk = {}; PF.last = {}; PF.labor = {}; PF.byP = {};
  const R = PF.rates || RATES0;
  if (PF.mgr || demo) {
    PF.ent.forEach((e) => {
      if (e.kind !== "job" || !e.jobId || !e.date) return;
      const h = +e.hours || 0, w = monday(e.date), j = e.jobId;
      (PF.wk[j] ||= {})[w] = ((PF.wk[j] || {})[w] || 0) + h;
      if (!PF.last[j] || e.date > PF.last[j]) PF.last[j] = e.date;
      PF.labor[j] = (PF.labor[j] || 0) + h * (+R[lvlOf(person(e.pid))] || 0);
      const b = ((PF.byP[j] ||= {})[e.pid] ||= { h: 0, last: "" }); b.h += h; if (e.date > b.last) b.last = e.date;
    });
  } else {
    (PF.rows || []).forEach((r) => {
      const j = r.job_id, w = String(r.wk).slice(0, 10);
      (PF.wk[j] ||= {})[w] = (PF.wk[j][w] || 0) + (+r.hours || 0);
      const lastDay = addDays(w, 6) > today() ? today() : addDays(w, 6); // crew only know the week
      if (!PF.last[j] || lastDay > PF.last[j]) PF.last[j] = lastDay;
    });
  }
}
// Realtime hook from app.js live(): returns true when handled.
let perfT;
function perfLive(p) {
  if (p.table === "job_costs") {
    if (p.eventType === "DELETE") delete PF.costs[p.old.id]; else PF.costs[p.new.id] = p.new.data;
    PF.rates = { ...RATES0, ...(PF.costs._rates || {}) }; tally(); refresh(); return true;
  }
  if (p.table === "time_entries") {
    if (!PF.ready) return true;
    clearTimeout(perfT);
    perfT = setTimeout(async () => { if (PF.mgr) { if (p.eventType === "DELETE") PF.ent = PF.ent.filter((x) => x.id !== p.old.id); else { const o = p.new.data, i = PF.ent.findIndex((x) => x.id === o.id); if (o.kind === "job") { if (i < 0) PF.ent.push(o); else PF.ent[i] = o; } else if (i >= 0) PF.ent.splice(i, 1); } tally(); refresh(); } else { await loadPerf(); refresh(); } }, 400);
    return true;
  }
  return false;
}
function putCost(obj) {
  PF.costs[obj.id] = obj;
  if (obj.id === "_rates") PF.rates = { ...RATES0, ...obj };
  tally();
  if (demo) return savePerfDemo();
  if (PF.missing) { toast("Not saved: run supabase/jobcost.sql in Supabase first", 6000); return; }
  sb.from("job_costs").upsert({ id: obj.id, data: JSON.parse(JSON.stringify(obj)), updated_at: new Date().toISOString() })
    .then(({ error }) => { if (error) toast("Could not save: " + error.message, 6000); });
}

/* ---------- the numbers ---------- */
function matSpent(j) {
  if (Array.isArray(j.matLog)) return j.matLog.reduce((s, m) => s + (+m.qty || 0) * (+m.cost || 0), 0);
  return (j.site || []).reduce((s, m) => s + (+m.qty || 0) * (+(S.items.find((i) => i.id === m.itemId) || {}).cost || 0), 0);
}
function metrics(j) {
  const t = today(), hw = PF.wk[j.id] || {}, weeks = Object.keys(hw).sort();
  const H = r1(weeks.reduce((s, w) => s + hw[w], 0));
  const start = j.start || weeks[0] || "", end = jobEnd(j);
  const W = +j.days || (start && end ? countWD(start, end) : 0);
  const estB = W && +j.need ? W * +j.need * (S.cfg.hours || 10) : 0;
  const B = +j.budgetHrs || 0;
  const planPct = start && W ? clamp(countWD(start, t) / W, 0, 1) : null;
  const pct = j.pct === 0 || +j.pct ? clamp(+j.pct / 100, 0, 1) : null;
  // pace: the last 3 full weeks (only weeks since the job started); this week's so far if nothing earlier
  const w0 = monday(t), prev = [1, 2, 3].map((i) => addDays(w0, -7 * i)).filter((w) => !start || addDays(w, 6) >= start);
  let rate = prev.length ? prev.reduce((s, w) => s + (hw[w] || 0), 0) / prev.length : 0;
  if (!rate && hw[w0]) rate = hw[w0] / Math.max(1, countWD(w0, t));
  else if (!rate) rate = 0; else rate = rate / nstd(); // hours per standard workday
  let eac = null, how = "", fin = null;
  if (B) {
    if (pct != null && pct >= 1) { eac = H; how = "done"; }
    else if (pct != null && pct >= 0.1 && H > 0) { eac = H / pct; how = "pct"; }
    else if (end && rate > 0 && end >= t) { eac = H + rate * countWD(nextWD(t), end); how = "pace"; }
    else { eac = Math.max(B, H); how = "budget"; }
  }
  if (pct != null && pct < 1 && pct >= 0.1 && rate > 0 && eac != null) fin = addWorkdays(nextWD(t), Math.max(1, Math.ceil((eac - H) / rate)));
  if (how === "done") fin = PF.last[j.id] || t;
  const slip = fin && end ? (fin > end ? countWD(addDays(end, 1), fin) : -countWD(addDays(fin, 1), end)) : null;
  const prod = pct != null && pct >= 0.1 && H > 0 && B ? (pct * B) / H : null;
  const m = { j, H, B, estB, start, end, W, planPct, pct, rate, eac, how, fin, slip, prod, weeks: hw, last: PF.last[j.id] || "" };
  if (canMoney()) {
    const c = PF.costs[j.id] || {}, R = PF.rates || RATES0;
    const avgRate = (() => { const v = ["journeyman", "apprentice"].map((k) => +R[k] || 0).filter(Boolean); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; })();
    const lrate = +c.laborRate || (H && PF.labor[j.id] ? PF.labor[j.id] / H : avgRate);
    const costs = c.costs || [];
    const directMat = costs.filter((x) => x.kind === "Material bought for the job").reduce((s, x) => s + (+x.amount || 0), 0);
    const other = costs.filter((x) => x.kind !== "Material bought for the job").reduce((s, x) => s + (+x.amount || 0), 0);
    const L = +c.laborRate ? H * c.laborRate : PF.labor[j.id] || 0, M = matSpent(j) + directMat;
    const LB = B * lrate, MB = +c.matBudget || 0, OB = +c.otherBudget || 0;
    const LF = (eac ?? H) * lrate, MF = Math.max(M, MB), OF = Math.max(other, OB);
    const contract = +c.contract || +j.amount || 0;
    Object.assign(m, { c, lrate, L, M, O: other, LB, MB, OB, LF, MF, OF, cost: L + M + other, budget: LB + MB + OB, fcost: LF + MF + OF, contract,
      margin: contract ? contract - (LF + MF + OF) : null, planMargin: contract && (LB + MB + OB) ? contract - (LB + MB + OB) : null, ratesSet: lrate > 0 });
  }
  m.warn = warnings(m);
  const lv = m.warn.some((w) => w.lv === 2) ? 2 : m.warn.some((w) => w.lv === 1) ? 1 : 0;
  m.health = !B ? { k: "none", t: "No budget yet" } : lv === 2 ? { k: "red", t: "At risk" } : lv === 1 ? { k: "amber", t: "Watch" }
    : (pct == null && H < 0.05 * B) || (j.start && j.start > t) ? { k: "none", t: H ? "Too early to tell" : "Not started" } : { k: "green", t: "On track" };
  m.rank = { red: 0, amber: 1, green: 2, none: 3 }[m.health.k];
  return m;
}
function warnings(m) {
  const W = [], t = today(), j = m.j, add = (lv, text, act) => W.push({ lv, text, act });
  if (!m.B) { if (m.H || WORKING.includes(j.status)) add(1, "No budget hours set, so there is nothing to measure against.", canMoney() ? "Set the budget (tap Budget)." : "Ask the office to set the budget."); return W; }
  if (m.prod != null && m.prod < 0.85) add(2, `Hours are running ${Math.round((1 / m.prod - 1) * 100)}% over for the work done. Heading for ${fH(m.eac)} h against ${fH(m.B)} h budgeted.`, "Talk to the lead now: crew size, rework, waiting on other trades, or extra work without a change order.");
  else if (m.prod != null && m.prod < 0.95) add(1, `Hours are ${Math.round((1 / m.prod - 1) * 100)}% over for the work done (forecast ${fH(m.eac)} h of ${fH(m.B)} h).`, "Check in with the lead before it grows.");
  if (m.H >= m.B && (m.pct == null || m.pct < 1)) add(2, `All ${fH(m.B)} budgeted hours are used${m.pct != null ? " at " + pctS(m.pct) + " complete" : ""}.`, "Decide on a change order or a recovery plan.");
  else if (m.pct == null && m.H >= 0.8 * m.B) add(1, `${pctS(m.H / m.B)} of budget hours are used and nobody has entered percent complete.`, "Have the lead update percent complete.");
  if (m.how === "pace" && m.eac > m.B * 1.1) add(1, `At the current pace the job uses about ${fH(m.eac)} h by the planned finish, ${fH(m.eac - m.B)} h over budget.`, "Enter percent complete for a firmer forecast.");
  if (m.slip != null && m.slip > 5) add(2, `Projected to finish ${dayShort(m.fin)}, ${m.slip} workdays after the planned ${dayShort(m.end)}.`, "Add crew, add a Friday, or reset the customer's expectations now.");
  else if (m.slip != null && m.slip > 2) add(1, `Projected to finish ${dayShort(m.fin)}, ${m.slip} workdays late.`, "Look at crew size for the next two weeks.");
  if (m.pct != null && m.planPct != null && m.pct < 1 && m.planPct - m.pct > 0.15) add(1, `Behind plan: ${pctS(m.pct)} done, ${pctS(m.planPct)} planned by today.`, "Find out what is holding it up.");
  if (j.status === "In progress" && m.start && m.start <= addDays(t, -7) && m.H > 0 && (!m.last || m.last < addDays(t, -7))) add(1, "No hours charged to this job in the last week.", "Check time entries or mark the job On hold.");
  if (m.pct != null && m.pct >= 0.1 && !m.H) add(1, `${pctS(m.pct)} complete but no hours have been charged to this job.`, "Check that the crew are picking this job in Time keeping.");
  if (m.pct != null && m.pct < 1 && j.pctAt && j.pctAt < Date.now() - 14 * 864e5) add(1, `Percent complete last updated ${dayShort(ymd(j.pctAt))}.`, "Ask the lead to update it; the forecast leans on it.");
  if (m.pct == null && m.H > 0.15 * m.B && m.H < 0.8 * m.B) add(0, "Percent complete has not been entered, so the forecast is based on pace only.", "Lead or manager: tap Update % complete.");
  if (canMoney() && m.ratesSet) {
    if (m.margin != null && m.margin < 0) add(2, m.H ? `Forecast cost ${money(m.fcost)} is more than the contract ${money(m.contract)}: a ${money(-m.margin)} loss.` : `The budget (${money(m.fcost)}) is more than the contract ${money(m.contract)}.`, m.H ? "Review change orders and the remaining scope." : "Recheck the estimate before the job starts.");
    else if (m.margin != null && m.planMargin > 0 && m.margin < 0.5 * m.planMargin) add(1, `Forecast margin ${money(m.margin)} is less than half of the ${money(m.planMargin)} planned.`, "Look for change orders and where hours are going.");
    if (m.MB && m.M > m.MB * 1.1) add(m.M > m.MB * 1.25 ? 2 : 1, `Material ${money(m.M)} is ${pctS(m.M / m.MB - 1)} over the ${money(m.MB)} budget.`, "Check for waste, theft, or material that should come back to the shop.");
    if (m.OB && m.O > m.OB * 1.1) add(1, `Other direct costs ${money(m.O)} are over the ${money(m.OB)} budget.`, "Check rental return dates.");
  }
  return W.sort((a, b) => b.lv - a.lv);
}

/* ---------- small pieces ---------- */
const HICON = { green: "✓", amber: "!", red: "✕", none: "–" };
const pill = (h) => `<span class="hp ${h.k}"><i aria-hidden="true">${HICON[h.k]}</i>${esc(h.t)}</span>`;
const meter = (label, frac, sub, tick, over) => `<div class="pm"><div class="pl"><span>${label}</span><b>${frac == null ? "–" : pctS(frac)}</b></div>
  <div class="pb${over ? " over" : ""}"><span style="width:${frac == null ? 0 : clamp(frac, 0, 1) * 100}%"></span>${tick != null ? `<i style="left:${clamp(tick, 0, 1) * 100}%" title="Planned by today"></i>` : ""}</div>${sub ? `<div class="ps">${sub}</div>` : ""}</div>`;
function spark(m) {
  const t = today(), w0 = monday(t), ws = Array.from({ length: 8 }, (_, i) => addDays(w0, -7 * (7 - i)));
  const v = ws.map((w) => m.weeks[w] || 0), mx = Math.max(1, ...v), plan = m.B && m.W ? (m.B / m.W) * nstd() : 0, top = Math.max(mx, plan);
  return `<div class="spk" aria-label="Hours per week, last 8 weeks">${ws.map((w, i) => `<span data-tip="Week of ${esc(dayShort(w))}: ${fH(v[i])} h" style="height:${Math.max(2, (v[i] / top) * 100)}%"></span>`).join("")}${plan ? `<i style="bottom:${(plan / top) * 100}%" title="Planned hours per week"></i>` : ""}</div>`;
}
function finText(m) {
  if (m.how === "done") return "Done";
  if (!m.end && !m.fin) return "No finish date";
  if (!m.fin) return "Plan " + dayShort(m.end);
  const s = m.slip;
  return `${dayShort(m.fin)}${m.end ? s > 0 ? ` <span class="bad">${s} day${s > 1 ? "s" : ""} late</span>` : s < 0 ? ` <span class="good">${-s} day${s < -1 ? "s" : ""} early</span>` : " on time" : ""}`;
}
function perfBanners() {
  const b = [];
  if (PF.err) b.push(`Could not load job hours: ${esc(PF.err)}`);
  if (!demo && PF.timeMissing) b.push("<b>The dashboard needs Time keeping set up first.</b> In Supabase, run <b>supabase/time.sql</b>, then <b>supabase/jobcost.sql</b>, then reload.");
  else if (!demo && PF.missing) b.push("<b>One database step for job performance.</b> In Supabase, open <b>SQL Editor</b>, click <b>New query</b>, paste the file <b>supabase/jobcost.sql</b> from the repo, and click <b>Run</b>. Then reload this page." + (PF.mgr ? "" : " (Until then crew cannot see job hours.)"));
  if (canMoney() && !(PF.rates && ["master", "journeyman", "apprentice", "other"].some((k) => +PF.rates[k]))) b.push(`<b>Labor cost per hour is not set,</b> so labor dollars and margin show as $0. <button class="btn sm alt" data-pf-rates>Set labor rates</button>`);
  return b.map((x) => `<div class="banner" style="margin:0 0 10px">${x}</div>`).join("");
}
const jobsSeg = (on) => `<div class="seg"><a href="#/jobs" class="${on === "list" ? "on" : ""}">List</a><a href="#/dash" class="${on === "dash" ? "on" : ""}">Dashboard</a></div>`;

/* ---------- all jobs at a glance ---------- */
function renderDash(v) {
  document.body.classList.add("widepage");
  const head = `<div class="head"><span class="tape">Active jobs</span>${jobsSeg("dash")}<span class="sp"></span>${canMoney() ? `<button class="btn sm alt" data-pf-rates>Labor rates</button>` : ""}</div>`;
  if (!ensurePerf()) { v.innerHTML = head + `<div class="empty">Loading job hours…</div>`; return; }
  const t = today(), w0 = monday(t), money_ = canMoney();
  let M = perfJobs().map(metrics).sort((a, b) => a.rank - b.rank || (b.j.status === "In progress") - (a.j.status === "In progress") || a.j.name.localeCompare(b.j.name));
  const mine = (m) => me.pid && (m.j.lead === me.pid || S.asg.some((a) => a.pid === me.pid && a.jobId === m.j.id && a.date >= addDays(t, -14) && a.date <= addDays(t, 14)));
  if (!money_) M = [...M.filter(mine), ...M.filter((m) => !mine(m))];
  const cnt = (k) => M.filter((m) => m.health.k === k).length;
  const hrsWk = M.reduce((s, m) => s + (m.weeks[w0] || 0), 0), hrsLast = M.reduce((s, m) => s + (m.weeks[addDays(w0, -7)] || 0), 0);
  let h = head + perfBanners();
  h += `<div class="kpis">
    <div class="kpi"><b>${M.length}</b><span>active jobs</span></div>
    <div class="kpi red"><b>${cnt("red")}</b><span><i>✕</i> at risk</span></div>
    <div class="kpi amber"><b>${cnt("amber")}</b><span><i>!</i> to watch</span></div>
    <div class="kpi green"><b>${cnt("green")}</b><span><i>✓</i> on track</span></div>
    <div class="kpi"><b>${fH(hrsWk)}</b><span>hours this week (${fH(hrsLast)} last)</span></div>
    ${money_ ? (() => { const c = M.reduce((s, m) => s + (m.contract || 0), 0), mg = M.filter((m) => m.margin != null).reduce((s, m) => s + m.margin, 0), pm = M.filter((m) => m.planMargin != null).reduce((s, m) => s + m.planMargin, 0);
      return `<div class="kpi"><b>${money(c)}</b><span>contract value</span></div><div class="kpi${mg < pm * 0.8 ? " amber" : ""}"><b>${money(mg)}</b><span>forecast margin${pm ? " (planned " + money(pm) + ")" : ""}</span></div>`; })() : ""}
  </div>`;
  const WL = M.flatMap((m) => m.warn.filter((w) => w.lv > 0).map((w) => ({ ...w, m }))).sort((a, b) => b.lv - a.lv);
  if (WL.length) {
    const show = UI.pfAllW ? WL : WL.slice(0, 6);
    h += `<h2 class="sect">Early warnings <span class="tag ${WL.some((w) => w.lv === 2) ? "red" : "amber"}">${WL.length}</span></h2><div class="wl">${show.map((w) => `<a class="wn ${w.lv === 2 ? "red" : "amber"}" href="#/job/${enc(w.m.j.id)}/perf"><i aria-hidden="true">${w.lv === 2 ? "✕" : "!"}</i><span><b>${esc(w.m.j.name)}</b> · ${esc(w.text)}<small>${esc(w.act)}</small></span></a>`).join("")}</div>
      ${WL.length > 6 ? `<button class="btn sm alt" data-pf-allw style="margin-top:6px">${UI.pfAllW ? "Show fewer" : "Show all " + WL.length}</button>` : ""}`;
  } else if (M.length) h += `<div class="ok">✓ No early warnings on active jobs.</div>`;
  h += `<h2 class="sect">${money_ ? "All jobs" : "How the jobs are doing"}<span class="sp"></span><span class="note">Worst first</span></h2>`;
  h += `<div class="pgrid">${M.map((m) => card(m, !money_ && mine(m))).join("") || `<div class="empty">No jobs are Awarded, In progress or On hold.</div>`}</div>`;
  h += `<p class="note">Work done is percent complete as entered by the lead or a manager (the tick is where the schedule says it should be today). Hours used is hours charged in Time keeping against the budget. Forecasts use the last three weeks' pace.${money_ ? " Dollars are only shown to managers." : " Crew see hours only; dollars are for managers."}</p>`;
  v.innerHTML = h;
}
function card(m, mine) {
  const j = m.j, money_ = canMoney();
  const over = m.B && m.pct != null ? m.H / m.B > m.pct + 0.05 : m.B && m.planPct != null ? m.H / m.B > m.planPct + 0.1 : false;
  return `<a class="pc2 ${m.health.k}" href="#/job/${enc(j.id)}/perf" style="--c:${jobColor(j.id)}">
    <div class="t"><h3>${esc(j.name)}</h3>${pill(m.health)}</div>
    <div class="note">${esc([j.status !== "In progress" ? j.status : "", j.customer, person(j.lead)?.name ? "Lead " + person(j.lead).name : ""].filter(Boolean).join(" · "))}${mine ? ` <span class="tag blue">You're on this job</span>` : ""}</div>
    ${meter("Work done", m.pct, m.pct == null ? "Not entered yet" : "", m.planPct)}
    ${meter("Hours used", m.B ? m.H / m.B : null, m.B ? `${fH(m.H)} of ${fH(m.B)} h${m.eac != null && m.how !== "budget" ? ` · forecast <b class="${m.eac > m.B * 1.05 ? "bad" : ""}">${fH(m.eac)} h</b>` : ""}` : `${fH(m.H)} h charged, no budget`, null, over)}
    <div class="pr"><span>Finish</span><b>${finText(m)}</b></div>
    ${money_ && m.contract ? `<div class="pr"><span>Cost so far</span><b>${money(m.cost)} of ${money(m.budget)}</b></div><div class="pr"><span>Forecast margin</span><b class="${m.margin < 0 ? "bad" : m.planMargin && m.margin < 0.5 * m.planMargin ? "warn" : ""}">${m.ratesSet ? money(m.margin) + " (" + Math.round((m.margin / m.contract) * 100) + "%)" : "Set labor rates"}</b></div>` : ""}
    ${spark(m)}
    ${m.warn[0] && m.warn[0].lv ? `<div class="w1 ${m.warn[0].lv === 2 ? "red" : "amber"}">${esc(m.warn[0].text)}</div>` : ""}
  </a>`;
}

/* ---------- one job ---------- */
function renderJobPerf(v, id) {
  document.body.classList.add("widepage");
  const j = jobById(id);
  if (!j) { v.innerHTML = `<div class="empty">That job was not found. <a href="#/dash">Back to the dashboard</a></div>`; return; }
  const top = `<p style="margin:0 0 6px"><a href="#/dash" style="text-decoration:none">‹ Dashboard</a></p>
    <div class="head" style="margin-bottom:6px"><h1 style="font-size:30px">${esc(j.name)}</h1>${statusTag(j)}<span class="sp"></span>${jobSeg(j, "perf")}</div>`;
  if (!ensurePerf()) { v.innerHTML = top + `<div class="empty">Loading job hours…</div>`; return; }
  const m = metrics(j), money_ = canMoney();
  let h = top + perfBanners();
  h += `<div class="btns" style="margin:0 0 10px">${pill(m.health)}<span class="sp" style="flex:1"></span>${canPct(j) ? `<button class="btn sm blue" data-pf-pct="${esc(j.id)}">Update % complete</button>` : ""}${money_ ? `<button class="btn sm alt" data-pf-budget="${esc(j.id)}">Budget</button><button class="btn sm alt" data-pf-cost="${esc(j.id)}">+ Cost</button>` : ""}</div>`;
  h += `<div class="kpis">
    <div class="kpi"><b>${m.pct == null ? "–" : pctS(m.pct)}</b><span>work done${m.planPct != null ? " (plan " + pctS(m.planPct) + ")" : ""}</span></div>
    <div class="kpi"><b>${fH(m.H)}${m.B ? `<small> / ${fH(m.B)} h</small>` : " h"}</b><span>hours used${m.B ? " (" + pctS(m.H / m.B) + ")" : ""}</span></div>
    <div class="kpi${m.eac > m.B * 1.1 ? " red" : m.eac > m.B * 1.02 ? " amber" : ""}"><b>${m.eac == null ? "–" : fH(m.eac) + " h"}</b><span>forecast at finish${m.eac != null && m.B ? " (" + (m.eac >= m.B ? "+" : "") + fH(m.eac - m.B) + ")" : ""}</span></div>
    <div class="kpi${m.slip > 5 ? " red" : m.slip > 2 ? " amber" : ""}"><b>${m.fin ? esc(dayShort(m.fin)) : m.end ? esc(dayShort(m.end)) : "–"}</b><span>${m.fin ? "projected finish" + (m.end ? " (plan " + esc(dayShort(m.end)) + ")" : "") : m.end ? "planned finish" : "no finish date"}</span></div>
    <div class="kpi"><b>${m.prod == null ? "–" : Math.round(m.prod * 100) + "%"}</b><span>productivity (100% = as budgeted)</span></div>
    <div class="kpi"><b>${fH(m.rate * nstd())} h</b><span>per week lately${m.B && m.W ? " (plan " + fH((m.B / m.W) * nstd()) + ")" : ""}</span></div>
  </div>`;
  if (m.warn.length) h += m.warn.map((w) => `<div class="wn ${w.lv === 2 ? "red" : w.lv === 1 ? "amber" : "info"}"><i aria-hidden="true">${w.lv === 2 ? "✕" : w.lv === 1 ? "!" : "i"}</i><span>${esc(w.text)}<small>${esc(w.act)}</small></span></div>`).join("");
  else if (m.B) h += `<div class="ok">✓ Nothing to flag. Hours and schedule are in line with the plan.</div>`;
  h += `<div class="two" style="margin-top:6px"><div><h2 class="sect">Hours: charged vs budget</h2><div class="card chartc" id="pfCum"></div></div>
    <div><h2 class="sect">Hours per week</h2><div class="card chartc" id="pfWk"></div></div></div>`;
  if (money_) {
    const row = (k, b, s, f, x = "") => `<tr${x}><th>${k}</th><td>${b == null ? "" : money(b)}</td><td>${money(s)}</td><td class="${b && f > b * 1.05 ? "bad" : ""}">${money(f)}</td></tr>`;
    h += `<h2 class="sect">Cost<span class="sp"></span><span class="note">${m.ratesSet ? "Labor at " + money(m.lrate) + "/h" + (m.c.laborRate ? " (this job)" : " (by level)") : "Labor rates not set"}</span></h2>
      <div class="card" style="overflow-x:auto"><table class="ct"><tr><th></th><th>Budget</th><th>So far</th><th>Forecast</th></tr>
      ${row("Labor", m.LB, m.L, m.LF)}${row("Material", m.MB, m.M, m.MF)}${row("Other direct", m.OB, m.O, m.OF)}${row("Total cost", m.budget, m.cost, m.fcost, ' class="tot"')}
      ${m.contract ? `<tr><th>Contract</th><td colspan="3">${money(m.contract)}</td></tr><tr class="tot"><th>Margin</th><td>${m.planMargin == null ? "" : money(m.planMargin)}</td><td></td><td class="${m.margin < 0 ? "bad" : ""}">${money(m.margin)} (${Math.round((m.margin / m.contract) * 100)}%)</td></tr>` : `<tr><th>Contract</th><td colspan="3"><button class="btn sm alt" data-pf-budget="${esc(j.id)}">Add the contract amount</button></td></tr>`}
      </table></div>`;
    const C = (m.c.costs || []).slice().sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    h += `<h2 class="sect">Direct costs <span class="tag">${money(C.reduce((s, x) => s + (+x.amount || 0), 0))}</span><span class="sp"></span><button class="btn sm alt" data-pf-cost="${esc(j.id)}">+ Add a cost</button></h2>
      <div class="list">${C.map((x) => `<button class="row" data-pf-cost="${esc(j.id)}" data-cid="${esc(x.id)}"><span><div class="nm">${esc(x.what || x.kind)}</div><div class="mt">${esc([x.kind, x.vendor, x.date ? dayShort(x.date) : "", x.note].filter(Boolean).join(" · "))}</div></span><span class="r"><b>${money(x.amount)}</b></span></button>`).join("") || `<div class="empty">Rentals, subcontractors, permits, dumpsters, and material bought straight for the job go here.</div>`}</div>
      <p class="note">Material bought for the job counts as Material in the cost table; everything else is Other direct.</p>`;
    const ML = Array.isArray(j.matLog) ? j.matLog : (j.site || []).map((x) => ({ ...x, cost: +(S.items.find((i) => i.id === x.itemId) || {}).cost || 0 }));
    const byI = {}; ML.forEach((x) => { const k = x.itemId || x.name; const b = (byI[k] ||= { name: x.name, unit: x.unit, qty: 0, amt: 0 }); b.qty += +x.qty || 0; b.amt += (+x.qty || 0) * (+x.cost || 0); });
    const MI = Object.values(byI).filter((x) => x.qty > 0).sort((a, b) => b.amt - a.amt);
    h += `<h2 class="sect">Material from the shop <span class="tag">${money(matSpent(j))}</span></h2>
      <div class="list">${MI.slice(0, 12).map((x) => `<div class="row"><span><div class="nm">${esc(x.name)}</div><div class="mt">${fmtQ(x.qty)} ${esc(x.unit || "ea")}${x.amt ? "" : " · no cost on the item"}</div></span><span class="r">${money(x.amt)}</span></div>`).join("") || `<div class="empty">Nothing sent from shop stock yet (Send materials on the job page).</div>`}</div>
      ${MI.length > 12 ? `<p class="note">and ${MI.length - 12} more.</p>` : ""}<p class="note">Valued at each item's cost in Shop inventory when it was sent. Items with no cost count as $0.</p>`;
    const BP = Object.entries(PF.byP[j.id] || {}).sort((a, b) => b[1].h - a[1].h);
    if (BP.length) h += `<h2 class="sect">Hours by person</h2><div class="list">${BP.map(([pid, b]) => `<div class="row"><span><div class="nm">${person(pid) ? lvBadge(person(pid)) + " " : ""}${esc(pname(pid))}</div><div class="mt">Last on ${esc(dayShort(b.last))}</div></span><span class="r"><b>${fH(b.h)} h</b></span></div>`).join("")}</div>`;
  } else h += `<p class="note">Crew see hours and schedule. Dollars on this job are visible to managers.</p>`;
  const PL = (j.pctLog || []).slice(0, 8);
  if (PL.length) h += `<h2 class="sect">Percent complete updates</h2><div class="list">${PL.map((x) => `<div class="row"><span><div class="nm">${x.pct}%</div><div class="mt">${esc([x.by, dayShort(ymd(x.at)), x.note].filter(Boolean).join(" · "))}</div></span></div>`).join("")}</div>`;
  v.innerHTML = h;
  drawCharts(m);
}
function jobSeg(j, on) { return `<div class="seg"><a href="#/job/${enc(j.id)}" class="${on === "info" ? "on" : ""}">Details</a><a href="#/job/${enc(j.id)}/perf" class="${on === "perf" ? "on" : ""}">Performance</a></div>`; }

/* ---------- charts (SVG drawn at the card's real width so text stays readable on a phone) ---------- */
let lastM = null;
function drawCharts(m) { lastM = m; cumChart(m); wkChart(m); }
addEventListener("resize", () => { clearTimeout(perfT); perfT = setTimeout(() => { if (lastM && $("#pfCum")) drawCharts(lastM); }, 150); });
function niceTicks(max, n = 4) { const raw = max / n, p = Math.pow(10, Math.floor(Math.log10(raw || 1))), f = raw / p, st = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; const out = []; for (let v = 0; v <= max + 1e-9; v += st) out.push(v); return out; }
function axisDates(d0, d1, n) { const span = (parseD(d1) - parseD(d0)) / 864e5, out = []; const step = Math.max(7, Math.ceil(span / n / 7) * 7); for (let d = monday(d0); d <= d1; d = addDays(d, step)) if (d >= d0) out.push(d); return out; }
function cumChart(m) {
  const el = $("#pfCum"); if (!el) return;
  const t = today(), wks = Object.keys(m.weeks).sort();
  const d0 = [m.start, wks[0]].filter(Boolean).sort()[0] || addDays(t, -28);
  const d1 = [m.end, m.fin, t, wks.length ? addDays(wks[wks.length - 1], 6) : ""].filter(Boolean).sort().pop();
  const Wd = el.clientWidth - 28 || 320, Hd = 230, pl = 44, pr = 12, pt = 14, pb = 26;
  const ymax = Math.max(10, m.B, m.H, m.eac || 0) * 1.1;
  const X = (d) => pl + ((parseD(d) - parseD(d0)) / Math.max(864e5, parseD(d1) - parseD(d0))) * (Wd - pl - pr), Y = (v) => pt + (1 - v / ymax) * (Hd - pt - pb);
  // actual: running total at the end of each week up to today
  const act = [[d0, 0]]; let cum = 0;
  for (let w = monday(d0); w <= t; w = addDays(w, 7)) { cum += m.weeks[w] || 0; const e = addDays(w, 6) > t ? t : addDays(w, 6); act.push([e < d0 ? d0 : e, cum, w, m.weeks[w] || 0]); }
  // planned: budget hours spread evenly over the workdays from start to finish
  const plan = m.B && m.start && m.end ? (() => { const P = [[m.start, 0]]; for (let w = monday(m.start); w <= m.end; w = addDays(w, 7)) { const e = addDays(w, 6) > m.end ? m.end : addDays(w, 6); P.push([e, (m.B * countWD(m.start, e)) / (m.W || 1)]); } return P; })() : null;
  const planAt = (d) => plan ? (m.B * clamp(countWD(m.start, d) / (m.W || 1), 0, 1)) : null;
  const path = (P) => P.map((p, i) => (i ? "L" : "M") + X(p[0]).toFixed(1) + "," + Y(p[1]).toFixed(1)).join("");
  const gy = niceTicks(ymax);
  let s = `<svg width="${Wd}" height="${Hd}" role="img" aria-label="Cumulative hours charged against budget">`;
  s += gy.map((v) => `<line x1="${pl}" x2="${Wd - pr}" y1="${Y(v)}" y2="${Y(v)}" class="g"/><text x="${pl - 6}" y="${Y(v) + 4}" class="ax" text-anchor="end">${fH(v)}</text>`).join("");
  s += axisDates(d0, d1, Math.max(2, Math.floor(Wd / 90))).map((d) => `<text x="${X(d)}" y="${Hd - 8}" class="ax" text-anchor="middle">${esc(dayShort(d))}</text>`).join("");
  if (t >= d0 && t <= d1) s += `<line x1="${X(t)}" x2="${X(t)}" y1="${pt}" y2="${Hd - pb}" class="today"/><text x="${X(t) + 4}" y="${pt + 8}" class="ax">Today</text>`;
  if (m.B) s += `<line x1="${pl}" x2="${Wd - pr}" y1="${Y(m.B)}" y2="${Y(m.B)}" class="bud"/><text x="${pl + 4}" y="${Y(m.B) - 5}" class="lab">Budget ${fH(m.B)} h</text>`;
  if (plan) s += `<path d="${path(plan)}" class="plan"/>`;
  if (m.eac != null && m.how !== "budget" && m.how !== "done") { const fe = m.fin || m.end || t; s += `<path d="M${X(t)},${Y(m.H)}L${X(fe < t ? t : fe)},${Y(m.eac)}" class="fc"/><circle cx="${X(fe < t ? t : fe)}" cy="${Y(m.eac)}" r="4" class="fcd"/><text x="${Math.min(X(fe < t ? t : fe), Wd - pr - 4)}" y="${Y(m.eac) - 8}" class="lab" text-anchor="end">Forecast ${fH(m.eac)} h</text>`; }
  s += `<path d="${path(act)}" class="act"/>`;
  const lp = act[act.length - 1]; s += `<circle cx="${X(lp[0])}" cy="${Y(lp[1])}" r="4" class="actd"/>`;
  // hover / tap columns
  s += act.slice(1).map((p, i) => { const x0 = i ? (X(act[i][0]) + X(p[0])) / 2 : pl, x1 = i < act.length - 2 ? (X(p[0]) + X(act[i + 2][0])) / 2 : X(p[0]) + 10, pa = planAt(p[0]);
    return `<rect x="${x0}" y="${pt}" width="${Math.max(2, x1 - x0)}" height="${Hd - pt - pb}" class="hit" data-tip="Week of ${esc(dayShort(p[2]))}: ${fH(p[3])} h&#10;Total ${fH(p[1])} h${pa != null ? " · plan " + fH(pa) + " h" : ""}"/>`; }).join("");
  s += `</svg>`;
  el.innerHTML = s + `<div class="lg"><span><i class="k act"></i>Charged</span>${plan ? `<span><i class="k plan"></i>Planned</span>` : ""}${m.eac != null && m.how !== "budget" && m.how !== "done" ? `<span><i class="k fc"></i>Forecast</span>` : ""}${m.B ? `<span><i class="k bud"></i>Budget</span>` : ""}</div>`;
}
function wkChart(m) {
  const el = $("#pfWk"); if (!el) return;
  const t = today(), w0 = monday(t), wks = Object.keys(m.weeks).sort();
  let a = wks[0] || addDays(w0, -49); if (m.start && monday(m.start) < a) a = monday(m.start);
  const L = []; for (let w = a; w <= w0; w = addDays(w, 7)) L.push(w);
  const ws = L.slice(-16), plan = m.B && m.W ? (m.B / m.W) * nstd() : 0;
  const Wd = el.clientWidth - 28 || 320, Hd = 230, pl = 40, pr = 10, pt = 14, pb = 26, mx = Math.max(10, plan, ...ws.map((w) => m.weeks[w] || 0)) * 1.1;
  const bw = (Wd - pl - pr) / ws.length, Y = (v) => pt + (1 - v / mx) * (Hd - pt - pb);
  let s = `<svg width="${Wd}" height="${Hd}" role="img" aria-label="Hours charged per week">`;
  niceTicks(mx, 3).forEach((v) => (s += `<line x1="${pl}" x2="${Wd - pr}" y1="${Y(v)}" y2="${Y(v)}" class="g"/><text x="${pl - 6}" y="${Y(v) + 4}" class="ax" text-anchor="end">${fH(v)}</text>`));
  ws.forEach((w, i) => { const v = m.weeks[w] || 0, x = pl + i * bw + 2, bwi = Math.max(3, bw - 4), y = Y(v), cur = w === w0;
    s += `<path d="M${x},${Hd - pb}V${y + 4}q0,-4 4,-4h${bwi - 8}q4,0 4,4V${Hd - pb}Z" class="bar${cur ? " cur" : ""}"/>`;
    s += `<rect x="${pl + i * bw}" y="${pt}" width="${bw}" height="${Hd - pt - pb}" class="hit" data-tip="Week of ${esc(dayShort(w))}${cur ? " (so far)" : ""}: ${fH(v)} h${plan ? "&#10;Plan " + fH(plan) + " h" : ""}"/>`;
    if (i % Math.ceil(ws.length / Math.max(2, Math.floor(Wd / 70))) === 0) s += `<text x="${pl + i * bw + bw / 2}" y="${Hd - 8}" class="ax" text-anchor="middle">${esc(dayShort(w))}</text>`; });
  if (plan) s += `<line x1="${pl}" x2="${Wd - pr}" y1="${Y(plan)}" y2="${Y(plan)}" class="plan"/><text x="${Wd - pr - 2}" y="${Y(plan) - 5}" class="lab" text-anchor="end">Plan ${fH(plan)} h/wk</text>`;
  s += `</svg>`;
  el.innerHTML = s + `<div class="lg"><span><i class="k cur" style="opacity:.6"></i>Hours charged</span><span><i class="k cur"></i>This week so far</span>${plan ? `<span><i class="k plan"></i>Planned per week</span>` : ""}</div>`;
}
// One tooltip for every [data-tip]: follows the pointer, and a tap on a phone shows it.
const tipEl = Object.assign(document.createElement("div"), { className: "tip", hidden: true }); document.body.appendChild(tipEl);
function showTip(e) {
  const t = e.target.closest?.("[data-tip]"); if (!t) { tipEl.hidden = true; return; }
  tipEl.textContent = t.dataset.tip; tipEl.hidden = false;
  const r = tipEl.getBoundingClientRect(), x = clamp(e.clientX + 12, 6, innerWidth - r.width - 6), y = e.clientY - r.height - 12 < 6 ? e.clientY + 16 : e.clientY - r.height - 12;
  tipEl.style.left = x + "px"; tipEl.style.top = y + "px";
}
document.addEventListener("pointermove", showTip); document.addEventListener("pointerdown", showTip);
addEventListener("scroll", () => (tipEl.hidden = true), { passive: true });

/* ---------- sheets ---------- */
function pctSheet(id) {
  const j = jobById(id), m = metrics(j), cur = j.pct ?? "";
  sheet(`<h2>Percent complete</h2><p class="note" style="margin-top:0">${esc(j.name)}. How much of the work is done, not how many hours are used. Walk the job and judge it by scope: rough-in, trim, panels, punch list.</p>
    <div class="form"><label class="w">Done<div style="display:flex;gap:10px;align-items:center"><input id="pcR" type="range" min="0" max="100" step="5" value="${esc(cur === "" ? Math.round((m.planPct || 0) * 100) : cur)}" style="flex:1;min-height:0;padding:0;border:0;background:none"><input id="pcN" type="number" inputmode="numeric" min="0" max="100" value="${esc(cur)}" style="width:86px" aria-label="Percent"><b>%</b></div></label>
    <label class="w">Note (optional)<input id="pcNote" placeholder="e.g. rough-in done on 2nd floor"></label></div>
    ${m.planPct != null ? `<p class="note">The schedule says ${pctS(m.planPct)} by today. ${fH(m.H)} of ${fH(m.B)} budgeted hours are charged.</p>` : ""}
    <div class="btns" style="margin-top:12px"><button class="btn blue wide" data-pf-pctsave="${esc(id)}">Save</button></div>`);
}
function budgetSheet(id) {
  const j = jobById(id), c = PF.costs[id] || {}, m = metrics(j);
  const f = (k, lab, val, ph) => `<label>${lab}<input id="bf-${k}" type="number" inputmode="decimal" value="${esc(val || "")}" placeholder="${esc(ph || "")}"></label>`;
  sheet(`<h2>Budget</h2><p class="note" style="margin-top:0">${esc(j.name)}. Crew see the hours; dollars stay with managers.</p>
    <div class="form">${f("hrs", "Budgeted labor hours", j.budgetHrs, m.estB ? String(m.estB) : "")}
    ${f("contract", "Contract amount $", c.contract || "", j.amount ? String(j.amount) : "")}
    ${f("mat", "Material budget $", c.matBudget)}${f("other", "Other direct budget $", c.otherBudget)}
    ${f("rate", "Labor $/hour for this job (optional)", c.laborRate, "Uses the rates by level")}</div>
    ${m.estB ? `<p class="note">From the schedule: ${+j.days || m.W} workdays × ${+j.need} crew × ${S.cfg.hours || 10} h = <b>${fH(m.estB)} h</b>. <button class="chip" data-pf-useest="${m.estB}" style="min-height:28px;padding:2px 10px">Use it</button></p>` : `<p class="note">Tip: give the job a duration and crew size on the Details tab and this can suggest the hours.</p>`}
    <div class="btns" style="margin-top:12px"><button class="btn blue wide" data-pf-budgetsave="${esc(id)}">Save budget</button></div>`);
}
function costSheet(jobId, cid) {
  const c = PF.costs[jobId] || {}, x = (c.costs || []).find((y) => y.id === cid) || { date: today(), kind: "Rental" };
  sheet(`<h2>${cid ? "Edit cost" : "Add a cost"}</h2><p class="note" style="margin-top:0">${esc(jobById(jobId).name)}</p>
    <div class="form"><label>Type<select id="cf-kind">${COSTK.map((k) => `<option${k === x.kind ? " selected" : ""}>${k}</option>`).join("")}</select></label>
    <label>Date<input id="cf-date" type="date" value="${esc(x.date || "")}"></label>
    <label class="w">What<input id="cf-what" value="${esc(x.what || "")}" placeholder="e.g. 19 ft scissor lift, 1 week"></label>
    <label>Vendor<input id="cf-vendor" value="${esc(x.vendor || "")}" placeholder="e.g. Sunbelt, CED"></label>
    <label>Amount $<input id="cf-amt" type="number" inputmode="decimal" value="${esc(x.amount ?? "")}"></label>
    <label class="w">Note<input id="cf-note" value="${esc(x.note || "")}" placeholder="PO, invoice number, return date"></label></div>
    <div class="btns" style="margin-top:12px"><button class="btn blue" style="flex:1" data-pf-costsave="${esc(jobId)}" data-cid="${esc(cid || "")}">${cid ? "Save" : "Add cost"}</button>${cid ? `<button class="btn alt" data-pf-costrm="${esc(jobId)}" data-cid="${esc(cid)}">Delete</button>` : ""}</div>`);
}
function ratesSheet() {
  const R = PF.rates || RATES0;
  sheet(`<h2>Labor cost per hour</h2><p class="note" style="margin-top:0">What an hour really costs the company by level: wage plus taxes, workers' comp, benefits. Used for labor dollars on every job (a job can override it in Budget). Managers only.</p>
    <div class="form">${[["master", "Master electrician"], ["journeyman", "Journeyman"], ["apprentice", "Apprentice"], ["other", "Helper or office"]].map(([k, l]) => `<label>${l} $/h<input id="rt-${k}" type="number" inputmode="decimal" value="${esc(+R[k] || "")}"></label>`).join("")}</div>
    <div class="btns" style="margin-top:12px"><button class="btn blue wide" data-pf-ratessave>Save rates</button></div>`);
}

/* ---------- events ---------- */
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-pf-pct],[data-pf-pctsave],[data-pf-budget],[data-pf-budgetsave],[data-pf-useest],[data-pf-cost],[data-pf-costsave],[data-pf-costrm],[data-pf-rates],[data-pf-ratessave],[data-pf-allw]");
  if (!t) return;
  const d = t.dataset;
  if (d.pfAllw !== undefined) { UI.pfAllW = !UI.pfAllW; return route(); }
  if (d.pfPct) return pctSheet(d.pfPct);
  if (d.pfPctsave) {
    const j = { ...jobById(d.pfPctsave) }, raw = $("#pcN").value;
    if (raw === "") { toast("Type or slide the percent"); return; }
    const v = clamp(Math.round(+raw), 0, 100);
    j.pct = v; j.pctAt = Date.now(); j.pctBy = me.name; j.pctLog = [{ at: Date.now(), pct: v, by: me.name, note: $("#pcNote").value.trim() }, ...(j.pctLog || [])].slice(0, 30); j.updated = Date.now();
    put("jobs", j); closeSheet(); toast(j.name + ": " + v + "% complete"); return route();
  }
  if (d.pfBudget) return budgetSheet(d.pfBudget);
  if (d.pfUseest) { $("#bf-hrs").value = d.pfUseest; return; }
  if (d.pfBudgetsave) {
    const id = d.pfBudgetsave, n = (k) => { const v = $("#bf-" + k).value.trim(); return v === "" ? 0 : Math.max(0, +v || 0); };
    const j = { ...jobById(id), budgetHrs: n("hrs"), updated: Date.now() }; put("jobs", j);
    putCost({ ...(PF.costs[id] || { costs: [] }), id, contract: n("contract"), matBudget: n("mat"), otherBudget: n("other"), laborRate: n("rate") });
    closeSheet(); toast("Budget saved"); return route();
  }
  if (d.pfCost) return costSheet(d.pfCost, d.cid || "");
  if (d.pfCostsave) {
    const id = d.pfCostsave, amt = +$("#cf-amt").value;
    if (!(amt || amt === 0) || $("#cf-amt").value === "") { toast("Type the amount"); return; }
    const c = { ...(PF.costs[id] || {}), id }, L = [...(c.costs || [])], x = { id: d.cid || uid("c"), kind: $("#cf-kind").value, date: $("#cf-date").value, what: $("#cf-what").value.trim(), vendor: $("#cf-vendor").value.trim(), amount: amt, note: $("#cf-note").value.trim(), by: me.name, at: Date.now() };
    const i = L.findIndex((y) => y.id === x.id); if (i < 0) L.push(x); else L[i] = x;
    putCost({ ...c, costs: L }); closeSheet(); toast(d.cid ? "Saved" : "Cost added"); return route();
  }
  if (d.pfCostrm) { if (!t.dataset.sure) { t.dataset.sure = 1; t.textContent = "Tap again to delete"; return; } const c = PF.costs[d.pfCostrm]; putCost({ ...c, costs: (c.costs || []).filter((y) => y.id !== d.cid) }); closeSheet(); return route(); }
  if (d.pfRates !== undefined) return ratesSheet();
  if (d.pfRatessave !== undefined) { const o = { ...RATES0, ...(PF.costs._rates || {}) }; ["master", "journeyman", "apprentice", "other"].forEach((k) => (o[k] = Math.max(0, +$("#rt-" + k).value || 0))); putCost(o); closeSheet(); toast("Labor rates saved"); return route(); }
});
document.addEventListener("input", (e) => {
  if (e.target.id === "pcR") $("#pcN").value = e.target.value;
  if (e.target.id === "pcN") $("#pcR").value = e.target.value;
});

/* ---------- demo (no database): hours from the demo schedule, a few budgets and costs ---------- */
function savePerfDemo() { try { localStorage.setItem(LSP, JSON.stringify({ costs: PF.costs })); } catch (e) {} }
function perfDemo() {
  PF.mgr = true;
  let saved = null; try { saved = JSON.parse(localStorage.getItem(LSP) || "null"); } catch (e) {}
  PF.costs = saved?.costs || {
    _rates: { ...RATES0, master: 78, journeyman: 64, apprentice: 38, other: 30 },
    j1: { id: "j1", contract: 46500, matBudget: 7000, otherBudget: 800, costs: [{ id: "c1", kind: "Disposal", date: addDays(today(), -12), what: "Dumpster, 10 yard", vendor: "Gallatin Waste", amount: 465 }] },
    j2: { id: "j2", contract: 148000, matBudget: 26000, otherBudget: 6000, costs: [{ id: "c2", kind: "Rental", date: addDays(today(), -3), what: "19 ft scissor lift, 4 weeks", vendor: "Sunbelt Rentals", amount: 1850 }, { id: "c3", kind: "Permit or fees", date: addDays(today(), -10), what: "Electrical permit", vendor: "City of Bozeman", amount: 420 }] },
    j3: { id: "j3", contract: 66000, matBudget: 14000, otherBudget: 3000, costs: [{ id: "c4", kind: "Rental", date: addDays(today(), -18), what: "Ride-on trencher, 3 days", vendor: "Sunbelt Rentals", amount: 1400 }, { id: "c5", kind: "Subcontractor", date: addDays(today(), -15), what: "Bore under driveway", vendor: "Bridger Boring", amount: 2800 }, { id: "c6", kind: "Material bought for the job", date: addDays(today(), -16), what: "2\" PVC and 4/0 aluminum", vendor: "CED Bozeman", amount: 9650 }] },
    j5: { id: "j5", contract: 52000, matBudget: 17000, otherBudget: 2500, costs: [] },
  };
  PF.rates = { ...RATES0, ...(PF.costs._rates || {}) };
  // time entries: everyone scheduled on a past day charged it (Four Corners runs long)
  const t = today();
  PF.ent = S.asg.filter((a) => a.date < t && a.jobId !== "off" && jobById(a.jobId)).map((a) => ({ id: "e" + a.id, pid: a.pid, date: a.date, kind: "job", jobId: a.jobId, hours: (+a.hours || 10) + (a.jobId === "j3" ? 1.5 : 0) }));
  // seed budgets once on the demo jobs so the dashboard shows each kind of job
  const seed = { j1: { pct: 82, f: 0.98 }, j3: { pct: 45, f: 0.78 }, j2: { pct: 6, f: 1 }, j5: { budgetHrs: 450 } };
  const items = { m1: 129, m2: 9.4, m3: 0.62, m4: 2.85, m5: 11.2 };
  S.items.forEach((x) => { if (items[x.id] && !x.cost) x.cost = items[x.id]; });
  const hrs = {}; PF.ent.forEach((e) => (hrs[e.jobId] = (hrs[e.jobId] || 0) + e.hours));
  S.jobs.forEach((j) => {
    const s = seed[j.id]; if (!s || j.budgetHrs) return;
    if (s.budgetHrs) j.budgetHrs = s.budgetHrs;
    else if (j.id === "j2") j.budgetHrs = 1200;
    else j.budgetHrs = Math.round(((hrs[j.id] || 100) / (s.pct / 100)) * s.f / 10) * 10;
    if (s.pct) { j.pct = s.pct; j.pctAt = Date.now() - 3 * 864e5; j.pctBy = "Mike"; j.pctLog = [{ at: j.pctAt, pct: s.pct, by: "Mike" }]; }
    if (j.id === "j3") j.end = j.end || "";
  });
  const j1 = jobById("j1"); if (j1 && !j1.matLog) j1.matLog = [{ at: Date.now() - 9 * 864e5, itemId: "m1", name: "12/2 NM-B Romex 250 ft", unit: "roll", qty: 14, cost: 129 }, { at: Date.now() - 8 * 864e5, itemId: "m4", name: "4\" square box 2-1/8 deep", unit: "ea", qty: 120, cost: 2.85 }, { at: Date.now() - 6 * 864e5, itemId: "m5", name: "20A single-pole breaker QO", unit: "ea", qty: 28, cost: 11.2 }];
  const j3 = jobById("j3"); if (j3 && !j3.matLog) j3.matLog = [{ at: Date.now() - 20 * 864e5, itemId: "m2", name: "1/2\" EMT 10 ft", unit: "stick", qty: 60, cost: 9.4 }, { at: Date.now() - 20 * 864e5, itemId: "m3", name: "1/2\" EMT set-screw connector", unit: "ea", qty: 120, cost: 0.62 }];
  saveDemo(); savePerfDemo();
  tally(); PF.ready = true;
}
