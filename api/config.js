// Public settings the page needs to reach Supabase. The anon key is safe to expose:
// row-level security in supabase/schema.sql decides what a signed-in person can do.
export default function handler(req, res) {
  const url = process.env.SUPABASE_URL, anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) return res.status(503).json({ error: "Supabase is not configured yet" });
  res.setHeader("Cache-Control", "public, max-age=300");
  res.status(200).json({ supabaseUrl: url, supabaseAnonKey: anonKey, claude: Boolean(process.env.ANTHROPIC_API_KEY) });
}
