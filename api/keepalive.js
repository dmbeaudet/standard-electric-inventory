// Daily keep-alive (Vercel Cron, see vercel.json). Supabase's free plan pauses a project
// after about a week with no database activity; this runs one tiny query a day so it never does.
// It reads nothing private: is_staff() returns false for a request that is not signed in.
export default async function handler(req, res) {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_ANON_KEY;
  if (!url || !key) return res.status(503).json({ ok: false, error: "Supabase is not configured" });
  try {
    const r = await fetch(url.replace(/\/$/, "") + "/rest/v1/rpc/is_staff", {
      method: "POST",
      headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: "{}",
    });
    res.setHeader("Cache-Control", "no-store");
    res.status(r.ok ? 200 : 502).json({ ok: r.ok, status: r.status, at: new Date().toISOString() });
  } catch (e) {
    res.status(502).json({ ok: false, error: String(e?.message || e) });
  }
}
