// UPC lookup: UPCitemdb's free trial API first, then Claude with web search to fill in
// the details (name, manufacturer, part number, category, data sheet). Staff only.
import Anthropic from "@anthropic-ai/sdk";
import { staffEmail } from "./_auth.js";

export const config = { maxDuration: 120 };

const client = new Anthropic();
const CATS = ["Wire", "Conduit", "Fittings", "Boxes", "Devices", "Breakers", "Connectors", "Fasteners", "Lighting", "Misc", "Tools"];

async function upcItemDb(upc) {
  try {
    const r = await fetch(`https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(upc)}`, { headers: { Accept: "application/json" } });
    if (!r.ok) return null;
    const j = await r.json();
    const it = j?.items?.[0];
    return it ? { title: it.title, brand: it.brand, model: it.model, description: it.description, category: it.category } : null;
  } catch { return null; }
}

function parseJson(text) {
  const m = text.match(/\{[\s\S]*\}/);
  try { return m ? JSON.parse(m[0]) : null; } catch { return null; }
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!(await staffEmail(req))) return res.status(401).json({ error: "Sign in first" });
  const upc = String(req.body?.upc || "").replace(/\D/g, "");
  if (upc.length < 8 || upc.length > 14) return res.status(400).json({ error: "That doesn't look like a UPC" });

  const hint = await upcItemDb(upc);
  if (!process.env.ANTHROPIC_API_KEY) return res.status(200).json({ found: Boolean(hint), source: "upcitemdb", item: hint && { name: hint.title, mfr: hint.brand || "", part: hint.model || "" } });

  const prompt = `An electrical contractor scanned UPC ${upc} in their warehouse.` +
    (hint ? ` A UPC database says: ${JSON.stringify(hint)}.` : " A UPC database had no match.") +
    ` Use web search to identify the exact product, its manufacturer part (catalog) number, and a manufacturer spec or data sheet page. ` +
    `Only report what you find; if you cannot identify it, set found to false. Write a short trade-style name like "20A duplex receptacle, TR, white". ` +
    `Return only JSON: {"found":true|false,"name":"","mfr":"","part":"","cat":one of ${JSON.stringify(CATS)},"unit":"ea|box|roll|stick|ft|bag","pack":"pack size if a box or bag, else empty","sheet":"https URL of the spec sheet or product page, or empty","confidence":"high"|"medium"|"low"}`;

  try {
    let messages = [{ role: "user", content: prompt }];
    let msg;
    for (let i = 0; i < 3; i++) {
      msg = await client.beta.messages.create({
        model: "claude-opus-5-5",
        max_tokens: 8000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low" },
        tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 4 }],
        messages,
      });
      if (msg.stop_reason !== "pause_turn") break;
      messages = [...messages, { role: "assistant", content: msg.content }];
    }
    if (msg.stop_reason === "refusal") return res.status(422).json({ error: "Claude declined this lookup" });
    const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    const out = parseJson(text);
    if (!out || !out.found) return res.status(200).json({ found: false, source: hint ? "upcitemdb" : "none", hint });
    if (out.sheet && !/^https:\/\//.test(out.sheet)) out.sheet = "";
    if (!CATS.includes(out.cat)) out.cat = "Misc";
    res.status(200).json({ found: true, source: hint ? "upcitemdb+claude" : "claude", item: out });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) return res.status(429).json({ error: "Claude is busy, try again in a minute" });
    if (err instanceof Anthropic.APIError) return res.status(502).json({ error: `Claude API error ${err.status}` });
    res.status(500).json({ error: "Lookup failed" });
  }
}
