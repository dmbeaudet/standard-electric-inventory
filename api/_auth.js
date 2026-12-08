// Shared check: is the caller signed in to Supabase and on the staff list?
import { createClient } from "@supabase/supabase-js";

export async function staffEmail(req) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data?.user?.email) return null;
  const { data: ok } = await sb.rpc("is_staff");
  return ok ? data.user.email : null;
}
