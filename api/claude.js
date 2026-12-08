// Server-side bridge to the Claude API. The API key never reaches the phone.
// Only signed-in staff (a valid Supabase session whose email is in the staff table) can call it.
import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";

export const config = { maxDuration: 300 };

const client = new Anthropic(); // reads ANTHROPIC_API_KEY
const MAX_IMAGES = 8;

async function staffEmail(req) {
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

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: "Claude is not configured" });
  const who = await staffEmail(req);
  if (!who) return res.status(401).json({ error: "Sign in first" });

  const { prompt, images = [], effort = "medium" } = req.body || {};
  if (typeof prompt !== "string" || !prompt.trim()) return res.status(400).json({ error: "Missing prompt" });
  if (!Array.isArray(images) || images.length > MAX_IMAGES) return res.status(400).json({ error: `Up to ${MAX_IMAGES} images` });

  const content = [
    ...images.map((data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: String(data) } })),
    { type: "text", text: prompt },
  ];

  try {
    const stream = client.beta.messages.stream({
      model: "claude-opus-5-5",
      max_tokens: 32000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: ["low", "medium", "high"].includes(effort) ? effort : "medium" },
      messages: [{ role: "user", content }],
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === "refusal") return res.status(422).json({ error: "Claude declined this request" });
    const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    res.status(200).json({ text, truncated: msg.stop_reason === "max_tokens" });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) return res.status(429).json({ error: "Claude is busy, try again in a minute" });
    if (err instanceof Anthropic.AuthenticationError) return res.status(500).json({ error: "The Claude API key is not valid" });
    if (err instanceof Anthropic.APIError) return res.status(502).json({ error: `Claude API error ${err.status}` });
    res.status(500).json({ error: "Could not reach Claude" });
  }
}
