import { createClient } from "jsr:@supabase/supabase-js@2";
import { cors, json } from "../_shared/plans.ts";
import { streamType } from "../_shared/catalog.ts";

// Demonstração por canal com controle no servidor: uma sessão por
// aparelho (fingerprint com hash) e canal; tempo = demo_seconds do canal.
// Assinante ativo/admin não consome demonstração (usa entregar-material).
async function sha256(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const { material_id, fingerprint } = await req.json().catch(() => ({}));
  if (!material_id || !String(fingerprint ?? "").trim())
    return json({ error: "invalid_demo" }, 400);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: mat } = await admin.from("materials")
    .select("name,url,enabled,demo_enabled,demo_seconds,availability")
    .eq("id", material_id).single();
  if (!mat?.enabled || !mat.demo_enabled) return json({ error: "demo_unavailable" }, 403);
  if (mat.availability === "offline") return json({ error: "channel_offline" }, 503);
  const seconds = Math.min(3600, Math.max(10, Number(mat.demo_seconds) || 60));
  const hash = await sha256(String(fingerprint).slice(0, 200));
  const { data: existing } = await admin.from("demo_sessions")
    .select("id,expires_at").eq("material_id", material_id)
    .eq("fingerprint_hash", hash).single();
  if (existing) return json({ error: "demo_used", seconds }, 409);
  const { error } = await admin.from("demo_sessions").insert({
    material_id, fingerprint_hash: hash,
    expires_at: new Date(Date.now() + seconds * 1000).toISOString() });
  if (error) return json({ error: "demo_used", seconds }, 409);
  return json({ name: mat.name, url: mat.url, type: streamType(mat.url), seconds });
});
